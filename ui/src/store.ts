import { create } from "zustand";
import { api, type GameEntry, type LiveMsg, type Status, type StoryNode, type VarValue } from "./api";
import { layoutGraph, type Group, type Positions } from "./layout";

export type Panel = "scenes" | "vars";
export type Link = { from: string; to: string };

type State = {
  loading: boolean;
  /** Games the user has added; the open one has `current`. */
  library: GameEntry[];
  /** The game's own version string. */
  version: string | null;
  nodes: Record<string, StoryNode>;
  positions: Positions | null;
  groups: Group[];
  visited: Set<string>;
  /** Starred nodes, in the order they were added. */
  favorites: string[];
  /** Variable paths pinned on top of the variables panel. */
  pins: string[];
  /** Is each condition true right now? null: cannot tell (not pure, or an error). */
  evals: Record<string, boolean | null>;
  /**
   * Last known in-game values by path; null: undefined in the game. The one
   * place every view of a variable reads from (pins, list, search, children),
   * so an edit or a change in the game shows the same everywhere.
   */
  varValues: Record<string, VarValue | null>;
  /** Bumped when variables may have changed (the story moved, one was set): shown values refetch. */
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
  selected: string | null;
  /** A highlighted connection: picked on the canvas or among the selected node's destinations. */
  edge: Link | null;
  follow: boolean;
  /** How much of the canvas the floating panels cover on each side, in pixels. */
  insets: { left: number; right: number };
  setInsets: (insets: { left: number; right: number }) => void;
  /** Bumped to ask the canvas to center on `focusKey`. */
  focusTick: number;
  focusKey: string | null;
  toast: { text: string; level: "error" | "info"; id: number } | null;

  load: () => Promise<void>;
  /** Jump the game to a node; reports the outcome as a toast. */
  jumpTo: (key: string) => Promise<void>;
  loadLibrary: () => Promise<void>;
  onLive: (m: LiveMsg) => void;
  select: (key: string | null) => void;
  selectEdge: (edge: Link | null) => void;
  /** A connection clicked on a canvas: its scene opens in the drawer, the connection lit; again, unlit. */
  pickEdge: (edge: Link) => void;
  focus: (key: string) => void;
  setFollow: (on: boolean) => void;
  notify: (text: string, level?: "error" | "info") => void;
  toggleFavorite: (key: string) => void;
  togglePin: (path: string) => void;
  setUnlock: (on: boolean) => void;
  fetchEvals: (exprs: string[]) => Promise<void>;
  fetchVars: (paths: string[]) => Promise<void>;
  /** Values read elsewhere (the full list, a search, a row's children) go into the same cache. */
  mergeVars: (values: Record<string, VarValue | null>) => void;
  setVar: (path: string, value: string) => Promise<void>;
  setPanel: (panel: Panel | null) => void;
  /** Browse to a node: select it and center the canvas on it. */
  open: (key: string) => void;
  /** Back (-1) or forward (+1) in the browsing history. */
  go: (delta: number) => void;
  setView: (view: "global" | "local") => void;
  setDepth: (depth: number) => void;
};

const emptyStatus: Status = { game: null, connected: false, status: "waiting", current: null, mainMenu: false, unlock: false };

// Each load() supersedes earlier ones: layout is async, and a slow load of the
// previous game must not overwrite the one just opened.
let loadGeneration = 0;

export const useStore = create<State>((set, get) => ({
  loading: true,
  library: [],
  version: null,
  nodes: {},
  positions: null,
  groups: [],
  visited: new Set(),
  favorites: [],
  pins: [],
  evals: {},
  varValues: {},
  varTick: 0,
  panel: (["scenes", "vars"] as const).find((p) => p === localStorage.getItem("mimir.panel")) ?? null,
  view: "global",
  history: [],
  hIndex: -1,
  depth: 3,
  status: emptyStatus,
  selected: null,
  edge: null,
  insets: { left: 0, right: 0 },
  follow: true,
  focusTick: 0,
  focusKey: null,
  toast: null,

  load: async () => {
    const gen = ++loadGeneration;
    const g = await api.story();
    if (gen !== loadGeneration) return;
    if (!g) {
      // No game open, or not exported yet: nothing to draw. (Status comes live.)
      set({ loading: false, version: null, nodes: {}, positions: null, groups: [],
        visited: new Set(), favorites: [], pins: [], evals: {}, varValues: {}, selected: null, edge: null, history: [], hIndex: -1 });
      return;
    }
    const nodes: Record<string, StoryNode> = {};
    for (const n of g.nodes) nodes[n.key] = n;
    const { positions, groups } = await layoutGraph(g.nodes, g.groups);
    if (gen !== loadGeneration) return;
    // A new build of the story may have lost what was picked or kept in history.
    const { selected, edge, history, hIndex } = get();
    const kept = history.filter((k) => nodes[k]);
    set({
      loading: false,
      version: g.version,
      nodes,
      positions,
      groups,
      selected: selected && nodes[selected] ? selected : null,
      edge: edge && nodes[edge.from] && nodes[edge.to] ? edge : null,
      history: kept,
      hIndex: history.slice(0, hIndex + 1).filter((k) => nodes[k]).length - 1,
      visited: new Set(g.visited),
      favorites: g.favorites,
      pins: g.watch,
      evals: {},
      varValues: {},
    });
  },

  jumpTo: async (key) => {
    if (!get().status.connected) return; // as the drawer's disabled button: nothing to jump in
    try {
      await api.jump(key);
      // Jumping is going to play there: follow the game from it again.
      set({ selected: null, edge: null, follow: true });
    } catch (e) {
      get().notify(`跳转失败：${(e as Error).message}`, "error");
    }
  },

  loadLibrary: async () => {
    set({ library: await api.games() });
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
        // A connection lit from the game's own node goes out with it, unless something is picked.
        set((s) => ({ status: { ...s.status, current: m.key }, varTick: s.varTick + 1, edge: s.selected ? s.edge : null }));
        break;
      case "visited":
        set((s) => {
          const visited = new Set(s.visited);
          m.keys.forEach((k) => visited.add(k));
          return { visited };
        });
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
      case "graph":
        void get().load();
        break;
      case "game":
        // Another game was opened (or the open one removed): drop the old graph,
        // so the canvas remounts and fits the new one.
        set({ loading: true, positions: null, nodes: {}, groups: [], selected: null, edge: null, follow: true, history: [], hIndex: -1 });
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

  togglePin: (path) => {
    const pins = get().pins;
    const next = pins.includes(path) ? pins.filter((p) => p !== path) : [...pins, path];
    set({ pins: next });
    api.setList("watch", next).catch((e) => get().notify(`收藏保存失败：${(e as Error).message}`, "error"));
  },

  setUnlock: (on) => {
    api.setUnlock(on).catch((e) => get().notify(`设置失败：${(e as Error).message}`, "error"));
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

  mergeVars: (values) => set((s) => ({ varValues: { ...s.varValues, ...values } })),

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
    set({ hIndex: hIndex + delta, selected: key, edge: null, follow: false });
    get().focus(key);
  },

  setView: (view) => set({ view }),
  setDepth: (depth) => set({ depth }),

  // Picking a node is looking somewhere else than the game: following pauses,
  // so the next line the game plays does not pull the view away. 「当前」 resumes it.
  select: (key) =>
    set((s) => {
      if (!key) return { selected: null, edge: null };
      if (key === s.history[s.hIndex]) return { selected: key, edge: null, follow: false };
      const history = [...s.history.slice(0, s.hIndex + 1), key].slice(-200);
      return { selected: key, edge: null, follow: false, history, hIndex: history.length - 1 };
    }),
  pickEdge: (e) => {
    if (get().edge?.from === e.from && get().edge?.to === e.to) return set({ edge: null });
    get().select(e.from);
    set({ edge: e });
  },
  selectEdge: (edge) => set({ edge }),
  setInsets: (insets) => set({ insets }),
  focus: (key) => set((s) => ({ focusKey: key, focusTick: s.focusTick + 1 })),
  setFollow: (on) => set({ follow: on }),
  notify: (text, level = "info") => {
    const id = Date.now();
    set({ toast: { text, level, id } });
    window.setTimeout(() => {
      if (get().toast?.id === id) set({ toast: null });
    }, 4000);
  },
}));
