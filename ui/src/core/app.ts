// What the UI asks of Mimir: the game library, the open game's story and its
// live link. One game is open at a time, as a GameSession.

import { invoke } from "@tauri-apps/api/core";
import { open } from "@tauri-apps/plugin-dialog";
import type { GraphResponse, LibraryResponse, LiveMsg, NodeDetail, StoryNode, VarChild, VarValue } from "../api";
import type { Node } from "./graph";
import { Library } from "./library";
import { Project } from "./project";
import { GameSession } from "./session";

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
  return (
    session?.statusMsg() ?? {
      type: "status", game: null, connected: false, status: "waiting", current: null, main_menu: false,
      tainted: false, unlock: false,
    }
  );
}

function need(): GameSession {
  if (!session) throw new Error("没有打开游戏");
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

async function libraryJson(): Promise<LibraryResponse> {
  const cur = session?.project.root ?? null;
  return { current: cur, games: (await library).games.map((g) => ({ ...g, current: g.root === cur })) };
}

/** A node as the UI sees it: without its statements and beats. */
function card({ stmts: _s, beats: _b, ...n }: Node): StoryNode {
  return n;
}

export const app = {
  // ------------------------------------------------------------ library

  games: libraryJson,

  addGame: (path: string) =>
    serial(async () => {
      const lib = await library;
      await openGame(lib, (await lib.add(path)).root);
      return libraryJson();
    }),

  openGame: (root: string) =>
    serial(async () => {
      const lib = await library;
      if (!lib.get(root)) throw new Error("不在游戏库里");
      await openGame(lib, root);
      return libraryJson();
    }),

  /** Forget the game and take the agent out of its folder. */
  removeGame: (root: string) =>
    serial(async () => {
      if (session?.project.root === root) {
        session.stop();
        session = null;
      }
      const uninstalled = await Project.open(root).then((p) => p.uninstallAgent(), () => []); // folder gone: nothing to clean
      await (await library).remove(root);
      broadcast({ type: "game" });
      broadcast(statusMsg());
      return { ...(await libraryJson()), uninstalled };
    }),

  pickFolder: async () => ({ path: await open({ directory: true, title: "选择 Ren'Py 游戏文件夹" }) }),

  launch: async () => {
    const exe = await need().project.launchTarget();
    if (!exe) throw new Error("找不到游戏的启动程序");
    await invoke("launch", { exe });
    return { ok: true, exe: exe.split(/[\\/]/).pop()! };
  },

  // ------------------------------------------------------------ story

  graph: async (): Promise<GraphResponse> => {
    await library; // the last game reopens first
    const g = session?.project.graph;
    if (!session || !g) return { ready: false, ...statusMsg() } as GraphResponse;
    const { game, meta } = session.project;
    return {
      ...(statusMsg() as Extract<LiveMsg, { type: "status" }>),
      ready: true,
      build: { name: game.name ?? null, version: game.version ?? null, renpy: game.renpy ?? null },
      nodes: [...g.nodes.values()].map(card),
      groups: g.groups,
      visited: [...session.visited].sort(),
      snapshots: meta.snapshots,
      favorites: meta.favorites,
      watch: meta.watch,
    };
  },

  node: async (key: string): Promise<NodeDetail> => {
    const s = need();
    const n = s.project.graph?.nodes.get(key);
    if (!n) throw new Error("没有这个节点");
    return { ...card(n), beats: n.beats, snapshot: s.project.hasSnapshot(key), visited: s.visited.has(key) };
  },

  jump: async (key: string, mode: "auto" | "direct" = "auto") => ({ ok: true, via: await need().jump(key, mode) }),

  undo: async () => {
    await need().undo();
    return { ok: true };
  },

  setList: async (name: "favorites" | "watch", items: string[]) => {
    await need().project.setList(name, items);
    return { ok: true };
  },

  setUnlock: async (on: boolean) => {
    const s = need();
    s.project.meta.unlock = on;
    await s.project.saveMeta();
    await s.pushUnlock();
    broadcast(s.statusMsg());
    return { ok: true };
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
    return { ok: true };
  },

  media: (file: string, width: number) => need().thumbnail(file, width),

  /** Live messages, starting with the current status. Returns the unsubscribe. */
  subscribe(onMsg: (m: LiveMsg) => void): () => void {
    listeners.add(onMsg);
    onMsg(statusMsg());
    return () => listeners.delete(onMsg);
  },
};
