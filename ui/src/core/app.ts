// What the UI asks of Mimir: the game library, the open game's story and its
// live link. One game is open at a time, as a GameSession.

import { invoke } from "@tauri-apps/api/core";
import { ask, open } from "@tauri-apps/plugin-dialog";
import { remove } from "@tauri-apps/plugin-fs";
import { NO_STATUS, type GameEntry, type LiveMsg, type NodeDetail, type Story, type StoryNode, type VarChild, type VarValue } from "../api";
import type { Node } from "./graph";
import { Library } from "./library";
import { Project } from "./project";
import { GameSession } from "./session";
import { forgetThumbs } from "./thumbs";
import { join } from "./files";
import { t } from "../i18n";

const listeners = new Set<(m: LiveMsg) => void>();
const broadcast = (m: LiveMsg) => listeners.forEach((l) => l(m));

let session: GameSession | null = null;
let switching: Promise<unknown> = Promise.resolve();

/** One library change at a time: opening a game must not race the next. */
function serial<T>(job: () => Promise<T>): Promise<T> {
  const run = switching.then(job, job);
  switching = run.catch(() => {});
  return run;
}

// The last game reopens on start.
const library = Library.load().then(async (lib) => {
  if (lib.last && lib.get(lib.last)) await openGame(lib, lib.last).catch((e) => console.error("[mimir] reopen:", e));
  return lib;
});

function statusMsg(): LiveMsg {
  return session?.statusMsg() ?? { type: "status", ...NO_STATUS };
}

function need(): GameSession {
  if (!session) throw new Error(t("error.noGame"));
  return session;
}

async function openGame(lib: Library, root: string): Promise<void> {
  if (session?.project.root === root) return;
  const project = await Project.open(root);
  session?.stop();
  session = new GameSession(project, broadcast);
  await session.start();
  await lib.opened(root, project.name);
  broadcast({ type: "game" });
  broadcast(statusMsg());
}

/** The library, newest first, with the open game marked. */
async function games(): Promise<GameEntry[]> {
  const cur = session?.project.root ?? null;
  return (await library).games.map((g) => ({ ...g, current: g.root === cur }));
}

/** A node as the UI sees it: without its statements and beats. */
function card({ stmts: _s, beats: _b, ...n }: Node): StoryNode {
  return n;
}

export const app = {
  // ------------------------------------------------------------ library

  games,

  addGame: (path: string) =>
    serial(async () => {
      const lib = await library;
      await openGame(lib, (await lib.add(path)).root);
    }),

  openGame: (root: string) =>
    serial(async () => {
      const lib = await library;
      if (!lib.get(root)) throw new Error(t("error.notInLibrary"));
      await openGame(lib, root);
    }),

  /** Forget the game, its cache included, and take the agent out of its folder. */
  removeGame: (root: string) =>
    serial(async () => {
      if (session?.project.root === root) {
        session.stop();
        session = null;
      }
      await Project.open(root).then((p) => p.uninstallAgent(), () => {}); // folder gone: nothing to clean
      const cache = await Project.cacheDir(root);
      await remove(cache, { recursive: true }).catch(() => {}); // never opened: no cache
      forgetThumbs(join(cache, "thumbs"));
      await (await library).remove(root);
      broadcast({ type: "game" });
      broadcast(statusMsg());
    }),

  confirmRemove: (name: string) =>
    ask(t("games.removeAsk", { name }), { title: "Mimir", kind: "warning", okLabel: t("games.remove"), cancelLabel: t("games.cancel") }),

  pickFolder: () => open({ directory: true, title: t("games.pickFolder") }),

  launch: async () => {
    const exe = await need().project.launchTarget();
    if (!exe) throw new Error(t("error.noExe"));
    await invoke("launch", { exe });
  },

  // ------------------------------------------------------------ story

  /** null: no game open, or not exported yet. */
  story: async (): Promise<Story | null> => {
    await library; // the last game reopens first
    const g = session?.project.graph;
    if (!session || !g) return null;
    const { game, meta } = session.project;
    return {
      version: game.version ?? null,
      nodes: [...g.nodes.values()].map(card),
      groups: g.groups,
      visited: [...session.visited].sort(),
      favorites: meta.favorites,
      watch: meta.watch,
    };
  },

  node: async (key: string): Promise<NodeDetail> => {
    const s = need();
    const n = s.project.graph?.nodes.get(key);
    if (!n) throw new Error(t("error.noNode"));
    return { ...card(n), beats: n.beats };
  },

  jump: (key: string) => need().jump(key),

  setList: async (name: "favorites" | "watch", items: string[]) => {
    await need().project.setList(name, items);
  },

  setUnlock: async (on: boolean) => {
    const s = need();
    s.project.meta.unlock = on;
    await s.project.saveMeta();
    await s.pushUnlock();
    broadcast(s.statusMsg());
  },

  // Variables, by access path (`kim.love`, `inventory[2]`): read from the running game.

  /** {path: value}; undefined paths are left out. */
  vars: (names: string[]) => need().query<Record<string, VarValue>>("/vars", { n: names }),
  /** Is each condition true right now? null when it cannot be evaluated safely. */
  evalConds: (exprs: string[]) => need().query<Record<string, boolean | null>>("/eval", { e: exprs }),
  /** Values at any depth inside the saved variables whose path matches the words
   * (translated words included); best matches first. */
  varSearch: (q: string) => need().query<(VarValue & { path: string })[]>("/vars/search", { q }),
  /** Every saved variable with its value, for browsing. */
  varList: () => need().query<(VarValue & { path: string })[]>("/vars/list"),
  varChildren: (path: string) => need().query<VarChild[]>("/vars/children", { p: path }),
  setVar: async (name: string, value: string) => {
    await need().setVar(name, value);
  },

  media: (file: string, width: number) => need().thumbnail(file, width),

  /** Live messages, starting with the current status. Returns the unsubscribe. */
  subscribe(onMsg: (m: LiveMsg) => void): () => void {
    listeners.add(onMsg);
    onMsg(statusMsg());
    return () => listeners.delete(onMsg);
  },
};
