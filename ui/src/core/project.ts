// A game project: its cache directory, story graph and persistent metadata.
//
//     <data>/games/<game_id>/
//         meta.json          fingerprint, snapshots, learned edges, the player's lists and helpers
//         export.json.gz     raw agent export (single source of truth)
//         thumbs/            thumbnail cache

import { exists, mkdir, readDir, readFile, readTextFile, remove, stat, writeFile, writeTextFile } from "@tauri-apps/plugin-fs";
import agentPy from "../../../agent/mimir_agent.py?raw";
import agentRpy from "../../../agent/zz_mimir.rpy?raw";
import { buildInWorker } from "./build";
import type { Export } from "./export";
import { baseName, dataRoot, join, readJson, sha1, writeJson } from "./files";
import type { StoryGraph } from "./graph";

const AGENT_FILES: [string, string][] = [["zz_mimir.rpy", agentRpy], ["mimir_agent.py", agentPy]];
// Files the agent and Ren'Py leave behind: removed on uninstall.
const AGENT_LEFTOVERS = ["zz_mimir.rpy", "mimir_agent.py", "zz_mimir.rpyc", "zz_mimir.rpyc.bak", "mimir_agent.json"];
const SKIP_DIRS = new Set(["saves", "cache", "__pycache__", "tl"]);

export type Meta = {
  fingerprint: string | null;
  snapshots: string[];
  learned: [string, string][];
  favorites: string[]; // node keys, in the order the player added them
  watch: string[]; // variable paths pinned in the variables panel
  unlock: boolean; // offer every menu choice, whatever its condition
};

export type AgentInfo = { port: number; token: string; agent: string };

export class Project {
  graph: StoryGraph | null = null;
  /** What the last export says about the game (the export itself stays on disk). */
  game: NonNullable<Export["game"]> = {};
  agent: string | null = null;

  private constructor(
    readonly root: string,
    readonly dir: string,
    public meta: Meta,
  ) {}

  get gamedir() {
    return join(this.root, "game");
  }
  get thumbs() {
    return join(this.dir, "thumbs");
  }
  private get metaPath() {
    return join(this.dir, "meta.json");
  }
  private get exportPath() {
    return join(this.dir, "export.json.gz");
  }

  static async open(root: string): Promise<Project> {
    if (!(await exists(join(root, "game")))) throw new Error(`not a Ren'Py game (no game/ folder): ${root}`);
    const id = (await sha1(root.toLowerCase())).slice(0, 12);
    const dir = join(await dataRoot, "games", `${[...baseName(root)].slice(0, 40).join("")}-${id}`);
    const meta = (await readJson<Partial<Meta>>(join(dir, "meta.json"))) ?? {};
    return new Project(root, dir, {
      fingerprint: null, snapshots: [], learned: [], favorites: [], watch: [], unlock: false, ...meta,
    });
  }

  async saveMeta(): Promise<void> {
    await mkdir(this.dir, { recursive: true });
    await writeJson(this.metaPath, this.meta);
  }

  /** The game's own name once exported, else its folder name. */
  get name(): string {
    return this.game.name || baseName(this.root);
  }

  // ------------------------------------------------------------ agent install

  /** Copy the agent into game/, where it is missing or out of date. */
  async installAgent(): Promise<void> {
    for (const [fn, text] of AGENT_FILES) {
      const p = join(this.gamedir, fn);
      if (!(await exists(p)) || (await readTextFile(p)) !== text) await writeTextFile(p, text);
    }
  }

  /** Remove every file the agent added to the game. Returns the names removed. */
  async uninstallAgent(): Promise<string[]> {
    const found = [];
    for (const fn of AGENT_LEFTOVERS) if (await exists(join(this.gamedir, fn))) found.push(join(this.gamedir, fn));
    const cache = join(this.gamedir, "__pycache__");
    if (await exists(cache)) {
      for (const e of await readDir(cache)) if (e.name.startsWith("mimir_agent.")) found.push(join(cache, e.name));
    }
    for (const p of found) await remove(p);
    return found.map(baseName);
  }

  async agentInfo(): Promise<AgentInfo | null> {
    try {
      return await readJson<AgentInfo>(join(this.gamedir, "mimir_agent.json"));
    } catch {
      return null; // being written by the game
    }
  }

  /** The game's launcher: Ren'Py ships `<name>.exe` next to `<name>.py` (older
   * builds add `<name>-32.exe`). */
  async launchTarget(): Promise<string | null> {
    const files = (await readDir(this.root)).filter((e) => e.isFile).map((e) => e.name).sort();
    for (const py of files.filter((f) => f.endsWith(".py"))) {
      const exe = py.slice(0, -3) + ".exe";
      if (files.includes(exe)) return join(this.root, exe);
    }
    const exes = files.filter((f) => f.endsWith(".exe") && !f.toLowerCase().includes("python"));
    const rank = (f: string) => (f.slice(0, -4).endsWith("-32") ? 1000 : 0) + f.length;
    exes.sort((a, b) => rank(a) - rank(b));
    return exes.length ? join(this.root, exes[0]) : null;
  }

  // ------------------------------------------------------------ export / graph

  /** Changes when the game's compiled script or archives do. */
  async fingerprint(): Promise<string> {
    const lines: string[] = [];
    const walk = async (dir: string, rel: string[]) => {
      const entries = await readDir(dir);
      const names = (pred: (e: (typeof entries)[0]) => boolean) => entries.filter(pred).map((e) => e.name).sort();
      for (const fn of names((e) => e.isFile)) {
        if (!(fn.endsWith(".rpa") || fn.endsWith(".rpyc")) || fn.startsWith("zz_mimir")) continue;
        const st = await stat(join(dir, fn));
        lines.push(`${join(...rel, fn)}|${st.size}|${Math.floor(st.mtime!.getTime() / 1000)}\n`);
      }
      for (const d of names((e) => e.isDirectory && !SKIP_DIRS.has(e.name))) await walk(join(dir, d), [...rel, d]);
    };
    await walk(this.gamedir, []);
    return sha1(lines.join(""));
  }

  async hasCurrentExport(): Promise<boolean> {
    return (await exists(this.exportPath)) && this.meta.fingerprint === (await this.fingerprint());
  }

  async loadCached(): Promise<void> {
    if (await exists(this.exportPath)) await this.rebuild(await readFile(this.exportPath));
  }

  async storeExport(gz: Uint8Array<ArrayBuffer>): Promise<void> {
    await mkdir(this.dir, { recursive: true });
    await writeFile(this.exportPath, gz);
    const fp = await this.fingerprint();
    if (this.meta.fingerprint !== fp) {
      // The game changed: snapshots and learned edges may no longer apply.
      Object.assign(this.meta, { fingerprint: fp, snapshots: [], learned: [] });
    }
    await this.saveMeta();
    await this.rebuild(gz);
  }

  private async rebuild(gz: Uint8Array<ArrayBuffer>): Promise<void> {
    const built = await buildInWorker(gz);
    this.graph = built.graph;
    this.game = built.game;
    this.agent = built.agent;
    for (const [a, b] of this.meta.learned) this.addEdge(a, b, false);
  }

  /** Record an observed transition a -> b. Returns true if it was new. */
  addEdge(a: string, b: string, persist = true): boolean {
    const nodes = this.graph?.nodes;
    const from = nodes?.get(a);
    const to = nodes?.get(b);
    if (!from || !to || a === b || from.out.some((e) => e.to === b)) return false;
    // b -> a already exists: a return from a call (shared scene back to its
    // caller) or a loop back, not new information.
    if (to.out.some((e) => e.to === a)) return false;
    from.out.push({ to: b, kind: "learned", text: null, cond: null });
    if (persist) {
      this.meta.learned.push([a, b]);
      void this.saveMeta();
    }
    return true;
  }

  /** Replace one of the player's lists (favorites, pinned variables). */
  async setList(name: "favorites" | "watch", items: string[]): Promise<void> {
    this.meta[name] = items;
    await this.saveMeta();
  }

  // ------------------------------------------------------------ snapshots

  static async snapshotSlot(key: string): Promise<string> {
    return "_mimir-n-" + (await sha1(key)).slice(0, 12);
  }

  hasSnapshot(key: string): boolean {
    return this.meta.snapshots.includes(key);
  }

  async markSnapshot(key: string): Promise<void> {
    if (this.hasSnapshot(key)) return;
    this.meta.snapshots.push(key);
    await this.saveMeta();
  }
}
