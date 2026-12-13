// One open game: its project plus the live link to its running agent. It
// translates statement positions into story nodes, learns transitions it
// observes, and makes thumbnails.

import type { LiveMsg, Status } from "../api";
import { Agent } from "./agent";
import { Project } from "./project";
import { thumbnail } from "./thumbs";
import { t } from "../i18n";

const JUMP_SETTLE = 1500; // ms after a jump during which transitions are not "natural"
const RETRY = 1500; // ms between attempts to reach the agent

type Broadcast = (msg: LiveMsg) => void;
type Event = { evt?: string; stmt?: string; level?: number; main_menu?: boolean } & Record<string, unknown>;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export class GameSession {
  agent: Agent | null = null;
  current: string | null = null;
  mainMenu = false;
  visited = new Set<string>();
  private lastJump = 0;
  status: Status["status"] = "waiting";
  private stopped = new AbortController();

  constructor(
    readonly project: Project,
    private broadcast: Broadcast,
  ) {}

  get connected(): boolean {
    return this.agent !== null;
  }

  // ------------------------------------------------------------ lifecycle

  async start(): Promise<void> {
    await this.project.loadCached();
    await this.project.installAgent();
    void this.agentLoop();
  }

  stop(): void {
    this.stopped.abort();
  }

  statusMsg(): LiveMsg {
    return {
      type: "status", game: { root: this.project.root, name: this.project.name }, connected: this.connected,
      status: this.status, current: this.current, mainMenu: this.mainMenu,
      unlock: this.project.meta.unlock,
    };
  }

  // ------------------------------------------------------------ agent link

  private async agentLoop(): Promise<void> {
    const signal = this.stopped.signal;
    while (!signal.aborted) {
      // Between game sessions: keep the agent current, so the next launch
      // loads the latest one (and re-exports if it exports more).
      await this.project.installAgent();
      const info = await this.project.agentInfo();
      if (info) {
        const agent = new Agent(info);
        try {
          const hello = await agent.get<{ agent: string }>("/hello", undefined, 5000);
          this.agent = agent;
          this.broadcast(this.statusMsg());
          await this.sync(agent, hello.agent);
          await this.pushUnlock();
          this.broadcast(this.statusMsg());
          await agent.events(signal, (evt) => this.onEvent(evt).catch((e) => console.error("[mimir] event", e)));
        } catch (e) {
          console.debug("[mimir] agent:", e); // the game is not running, or it quit
        }
        if (this.agent) {
          this.agent = null;
          this.status = "waiting";
          this.broadcast(this.statusMsg());
        }
      }
      await sleep(RETRY);
    }
  }

  private async sync(agent: Agent, version: string): Promise<void> {
    const p = this.project;
    const stale = p.graph === null || p.agent !== version; // a newer agent exports more
    if (stale || !(await p.hasCurrentExport())) {
      this.status = "exporting";
      this.broadcast(this.statusMsg());
      await p.storeExport(await agent.bytes("/export", undefined, 600_000)); // arrives still gzipped
      this.broadcast({ type: "graph" });
    }
    this.status = "ready";
    const seen = new Set(await agent.get<string[]>("/seen", undefined, 120_000));
    const g = p.graph;
    if (g) {
      const keys = new Set([...g.stmtToNode].filter(([sid, k]) => seen.has(sid) && g.nodes.has(k)).map(([, k]) => k));
      for (const k of keys) this.visited.add(k);
      this.broadcast({ type: "visited", keys: [...keys].sort() });
    }
  }

  private async onEvent(evt: Event): Promise<void> {
    const p = this.project;
    const g = p.graph;
    if (evt.evt === "error") {
      this.broadcast({ type: "toast", level: "error", text: String(evt.error) });
      return;
    }
    if (evt.evt === "var") {
      this.broadcast({ type: "var", name: String(evt.name), value: (evt.value as never) ?? null });
      return;
    }
    if (evt.evt !== "pos" || !g) return;

    const mainMenu = !!evt.main_menu;
    if (mainMenu !== this.mainMenu) {
      this.mainMenu = mainMenu;
      this.broadcast(this.statusMsg());
    }
    let key = this.mainMenu ? null : (g.stmtToNode.get(evt.stmt ?? "") ?? null);
    if (key !== null && !g.nodes.has(key)) key = null;
    if (key && key !== this.current) {
      const prev = this.current;
      const natural = prev !== null && Date.now() - this.lastJump > JUMP_SETTLE && evt.level === 0;
      if (natural && p.addEdge(prev, key)) this.broadcast({ type: "edge", from: prev, to: key });
      this.current = key;
      if (!this.visited.has(key)) {
        this.visited.add(key);
        this.broadcast({ type: "visited", keys: [key] });
      }
      this.broadcast({ type: "pos", key });
    } else if (key === null && this.mainMenu && this.current !== null) {
      this.current = null;
      this.broadcast({ type: "pos", key: null });
    }
  }

  // ------------------------------------------------------------ actions

  private need(): Agent {
    if (!this.agent) throw new Error(t("error.notConnected"));
    return this.agent;
  }

  private post(path: string, body: unknown): Promise<void> {
    return this.need().post(path, body);
  }

  /** Read from the running game. A deep search walks every variable: give it a minute. */
  query<T>(path: string, query?: Record<string, string | string[]>): Promise<T> {
    return this.need().get<T>(path, query, 60_000);
  }

  /** Jump the game to a node, with the variables as they are now. */
  async jump(key: string): Promise<void> {
    const node = this.project.graph?.nodes.get(key);
    if (!node) throw new Error(t("error.noNode"));
    this.lastJump = Date.now();
    await this.post("/jump", { target: node.stmts[0] });
  }

  /** Tell the agent whether to unlock menu choices: it forgets when the game quits. */
  async pushUnlock(): Promise<void> {
    if (this.agent) await this.post("/unlock", { on: this.project.meta.unlock });
  }

  async setVar(name: string, value: string): Promise<void> {
    await this.post("/setvar", { name, value });
  }

  thumbnail(file: string, width: number): Promise<string> {
    return thumbnail(this.project.thumbs, file, width, this.agent);
  }
}
