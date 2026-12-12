import { create } from "zustand";
import { api, type GameEntry, type GraphResponse, type LiveMsg, type Status, type StoryNode, type VarValue } from "./api";
import { layoutGraph, type Group, type Positions } from "./layout";

export type Panel = "favorites" | "watch";

type Build = { name: string | null; version: string | null; renpy: string | null };

type State = {
  loading: boolean;
  /** Games the user has added; the open one has `current`. */
  library: GameEntry[];
  build: Build | null;
  nodes: Record<string, StoryNode>;
  positions: Positions | null;
  groups: Group[];
  visited: Set<string>;
  snapshots: Set<string>;
  /** Starred nodes, in the order they were added. */
  favorites: string[];
  /** Variable paths the player watches. */
  watch: string[];
  /** Variable path -> value (a Python literal) the game keeps it at. */
  frozen: Record<string, string>;
  /** Is each condition true right now? null: cannot tell (not pure, or an error). */
  evals: Record<string, boolean | null>;
  /** Last known in-game values by path; null: undefined in the game. */
  varValues: Record<string, VarValue | null>;
  /** Bumped when variables may have changed (the story moved, one was set): watchers refetch. */
  varTick: number;
  /** Left panel, or null when collapsed. */
  panel: Panel | null;
  /** What the canvas shows. */
  view: "global" | "local";
  /** Hops shown each way around the focus node in the local view. */
  depth: number;
  /** Nodes the player has browsed, like a browser's history. */
  history: string[];
  hIndex: number;
  status: Status;
  /** The live WebSocket to Mimir Core is open. */
  live: boolean;
  selected: string | null;
  follow: boolean;
  /** Bumped to ask the canvas to center on `focusKey`. */
  focusTick: number;
  focusKey: string | null;
  toast: { text: string; level: "error" | "info"; id: number } | null;

  load: () => Promise<void>;
  /** Jump the game to a node; reports the outcome as a toast. */
  jumpTo: (key: string, mode?: "auto" | "direct") => Promise<void>;
  loadLibrary: () => Promise<void>;
  onLive: (m: LiveMsg) => void;
  select: (key: string | null) => void;
  focus: (key: string) => void;
  setFollow: (on: boolean) => void;
  setLive: (open: boolean) => void;
  notify: (text: string, level?: "error" | "info") => void;
  toggleFavorite: (key: string) => void;
  toggleWatch: (path: string) => void;
  /** Freeze a variable at `value` (a Python literal), or unfreeze it with null. */
  freeze: (path: string, value: string | null) => void;
  setUnlock: (on: boolean) => void;
  fetchEvals: (exprs: string[]) => Promise<void>;
  fetchVars: (paths: string[]) => Promise<void>;
  setVar: (path: string, value: string) => Promise<void>;
  setPanel: (panel: Panel | null) => void;
  /** Browse to a node: select it and center the canvas on it. */
  open: (key: string) => void;
  /** Back (-1) or forward (+1) in the browsing history. */
  go: (delta: number) => void;
  setView: (view: "global" | "local") => void;
  setDepth: (depth: number) => void;
};

const emptyStatus: Status = { game: null, connected: false, status: "waiting", current: null, main_menu: false, tainted: false, unlock: false };

// Each load() supersedes earlier ones: layout is async, and a slow load of the
// previous game must not overwrite the one just opened.
let loadGeneration = 0;

export const useStore = create<State>((set, get) => ({
  loading: true,
  library: [],
  build: null,
  nodes: {},
  positions: null,
  groups: [],
  visited: new Set(),
  snapshots: new Set(),
  favorites: [],
  watch: [],
  frozen: {},
  evals: {},
  varValues: {},
  varTick: 0,
  panel: (localStorage.getItem("mimir.panel") as Panel | null) || null,
  view: "global",
  history: [],
  hIndex: -1,
  depth: 3,
  status: emptyStatus,
  live: false,
  selected: null,
  follow: true,
  focusTick: 0,
  focusKey: null,
  toast: null,

  load: async () => {
    const gen = ++loadGeneration;
    const g: GraphResponse = await api.graph();
    if (gen !== loadGeneration) return;
    const status: Status = {
      game: g.game,
      connected: g.connected, status: g.status, current: g.current, main_menu: g.main_menu, tainted: g.tainted, unlock: g.unlock,
    };
    if (!g.ready) {
      // No game open, or not exported yet: nothing to draw.
      set({ loading: false, status, build: null, nodes: {}, positions: null, groups: [],
        visited: new Set(), snapshots: new Set(), favorites: [], watch: [], frozen: {}, evals: {}, varValues: {}, selected: null, history: [], hIndex: -1 });
      return;
    }
    const nodes: Record<string, StoryNode> = {};
    for (const n of g.nodes) nodes[n.key] = n;
    const { positions, groups } = await layoutGraph(g.nodes, g.groups);
    if (gen !== loadGeneration) return;
    set({
      loading: false,
      build: g.build,
      nodes,
      positions,
      groups,
      visited: new Set(g.visited),
      snapshots: new Set(g.snapshots),
      favorites: g.favorites,
      watch: g.watch,
      frozen: g.frozen,
      evals: {},
      varValues: {},
      status,
    });
  },

  jumpTo: async (key, mode = "auto") => {
    try {
      const r = await api.jump(key, mode);
      get().notify(r.via === "snapshot" ? "已读取快照跳转" : "已直接跳转（状态可能不一致）");
    } catch (e) {
      get().notify(`跳转失败：${(e as Error).message}`, "error");
    }
  },

  loadLibrary: async () => {
    const lib = await api.games();
    set({ library: lib.games });
  },

  onLive: (m) => {
    switch (m.type) {
      case "status": {
        const { type: _t, ...status } = m;
        const wasReady = get().positions !== null;
        set({ status });
        if (!wasReady && status.status === "ready") void get().load();
        break;
      }
      case "pos":
        set((s) => ({ status: { ...s.status, current: m.key }, varTick: s.varTick + 1 }));
        break;
      case "visited":
        set((s) => {
          const visited = new Set(s.visited);
          m.keys.forEach((k) => visited.add(k));
          return { visited };
        });
        break;
      case "snapshot":
        set((s) => ({ snapshots: new Set(s.snapshots).add(m.key) }));
        break;
      case "edge":
        set((s) => {
          const from = s.nodes[m.from];
          if (!from || from.out.some((e) => e.to === m.to)) return {};
          const updated = { ...from, out: [...from.out, { to: m.to, kind: "learned" as const, text: null, cond: null }] };
          return { nodes: { ...s.nodes, [m.from]: updated } };
        });
        break;
      case "var":
        set((s) => ({ varValues: { ...s.varValues, [m.name]: m.value }, varTick: s.varTick + 1 }));
        break;
      case "frozen":
        set({ frozen: m.frozen });
        break;
      case "graph":
        void get().load();
        break;
      case "game":
        // Another game was opened (or the open one removed): drop the old graph,
        // so the canvas remounts and fits the new one.
        set({ loading: true, positions: null, nodes: {}, groups: [], selected: null, follow: true, history: [], hIndex: -1 });
        void get().load();
        void get().loadLibrary();
        break;
      case "toast":
        get().notify(m.text, m.level);
        break;
    }
  },

  toggleFavorite: (key) => {
    const favs = get().favorites;
    const next = favs.includes(key) ? favs.filter((k) => k !== key) : [...favs, key];
    set({ favorites: next });
    api.setList("favorites", next).catch((e) => get().notify(`收藏保存失败：${(e as Error).message}`, "error"));
  },

  toggleWatch: (path) => {
    const watch = get().watch;
    const next = watch.includes(path) ? watch.filter((p) => p !== path) : [...watch, path];
    set({ watch: next });
    api.setList("watch", next).catch((e) => get().notify(`监视列表保存失败：${(e as Error).message}`, "error"));
  },

  freeze: (path, value) => {
    const frozen = { ...get().frozen };
    if (value === null) delete frozen[path];
    else frozen[path] = value;
    api.setFrozen(frozen).then(
      () => set({ frozen }),
      (e) => get().notify(`冻结失败：${(e as Error).message}`, "error"),
    );
  },

  setUnlock: (on) => {
    api.setUnlock(on).then(
      () => get().notify(on ? "已解锁全部选项：游戏里不满足条件的选项也可以选，前面标 »" : "已恢复选项的原始条件"),
      (e) => get().notify(`设置失败：${(e as Error).message}`, "error"),
    );
  },

  fetchEvals: async (exprs) => {
    if (!exprs.length || !get().status.connected) return;
    const got = await api.evalConds(exprs).catch(() => ({}) as Record<string, boolean | null>);
    set((s) => ({ evals: { ...s.evals, ...got } }));
  },

  fetchVars: async (paths) => {
    if (!paths.length || !get().status.connected) return;
    const got = await api.vars(paths).catch(() => ({}) as Record<string, VarValue>);
    set((s) => {
      const varValues = { ...s.varValues };
      for (const p of paths) varValues[p] = got[p] ?? null;
      return { varValues };
    });
  },

  setVar: async (path, value) => {
    try {
      await api.setVar(path, value);
    } catch (e) {
      get().notify(`修改失败：${(e as Error).message}`, "error");
    }
  },

  setPanel: (panel) => {
    localStorage.setItem("mimir.panel", panel ?? "");
    set({ panel });
  },

  open: (key) => {
    get().select(key);
    get().focus(key);
  },

  go: (delta) => {
    const { history, hIndex, nodes } = get();
    const key = history[hIndex + delta];
    if (!key || !nodes[key]) return;
    set({ hIndex: hIndex + delta, selected: key });
    get().focus(key);
  },

  setView: (view) => set({ view }),
  setDepth: (depth) => set({ depth }),

  select: (key) =>
    set((s) => {
      if (!key || key === s.history[s.hIndex]) return { selected: key };
      const history = [...s.history.slice(0, s.hIndex + 1), key].slice(-200);
      return { selected: key, history, hIndex: history.length - 1 };
    }),
  focus: (key) => set((s) => ({ focusKey: key, focusTick: s.focusTick + 1 })),
  setFollow: (on) => set({ follow: on }),
  setLive: (open) => {
    const was = get().live;
    set({ live: open });
    // Reconnected: resync everything we may have missed.
    if (open && !was && !get().loading) void get().load();
  },
  notify: (text, level = "info") => {
    const id = Date.now();
    set({ toast: { text, level, id } });
    window.setTimeout(() => {
      if (get().toast?.id === id) set({ toast: null });
    }, 4000);
  },
}));
