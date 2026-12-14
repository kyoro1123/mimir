import { create } from "zustand";
import { api, NO_STATUS, type GameEntry, type LiveMsg, type SceneGroup, type Status, type StoryNode, type VarValue } from "./api";
import { mainLine, nameGroups, ORDERS, scriptOrder, storyOrder, type Order } from "./core/order";
import { layoutGraph, type Arrangement, type Group, type Layout, type Positions } from "./layout";
import { t } from "./i18n";

export type Panel = "scenes" | "vars";
export type Link = { from: string; to: string };

type State = {
  loading: boolean;
  /** Games the user has added; the open one has `current`. */
  library: GameEntry[];
  /** The game's own version string. */
  version: string | null;
  nodes: Record<string, StoryNode>;
  /** Runs of related labels in one source file (core/groups.ts). */
  sceneGroups: SceneGroup[];
  /** Scenes by name family, or null when the names say little about the story. */
  names: { title: string; keys: string[] }[] | null;
  /** How the scenes are ordered, on the canvas and in the scenes panel alike. */
  order: Order;
  /** The canvas is being laid out again for a new order. */
  relayout: boolean;
  positions: Positions | null;
  /** The frames on the canvas, where they were laid out. */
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
  /** The panel the toolbar's button opens again. */
  lastPanel: Panel;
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
  /** Bumped to ask the canvas to center on `focusKey`. */
  focusTick: number;
  focusKey: string | null;
  toast: { text: string; level: "error" | "info"; id: number } | null;
  /** A jump waiting for the player to read, once, what jumping does. */
  pendingJump: string | null;

  load: () => Promise<void>;
  /** Jump the game to a node; reports the outcome as a toast. The first time, it asks first. */
  jumpTo: (key: string) => Promise<void>;
  /** Answer to the first jump's note: go ahead, or not. */
  answerJump: (go: boolean) => void;
  dismissToast: () => void;
  loadLibrary: () => Promise<void>;
  onLive: (m: LiveMsg) => void;
  select: (key: string | null) => void;
  selectEdge: (edge: Link | null) => void;
  /** A connection clicked on a canvas: its scene opens in the drawer, the connection lit; again, unlit. */
  pickEdge: (edge: Link) => void;
  focus: (key: string) => void;
  setFollow: (on: boolean) => void;
  /** Back to the game (「当前」): nothing picked, the views follow it again. */
  followGame: () => void;
  setInsets: (insets: { left: number; right: number }) => void;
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
  setOrder: (order: Order) => void;
};

/** The list with `x` taken out if it is there, else added at the end. */
const toggled = (list: string[], x: string) => (list.includes(x) ? list.filter((y) => y !== x) : [...list, x]);

/** The order in use: by name only where names follow the story. */
export const shownOrder = (s: { order: Order; names: State["names"] }): Order =>
  s.order === "names" && !s.names ? "story" : s.order;

type Story = Pick<State, "nodes" | "sceneGroups" | "names">;

// Per open story and order, worked out once: switching back and forth is
// instant, and an order always looks the same.
let arrangements = new Map<Order, Arrangement>();
let layouts = new Map<Order, Promise<Layout>>();

export function arrangementOf(o: Order, s: Story): Arrangement {
  if (!arrangements.has(o))
    arrangements.set(o, {
      sequence:
        o === "script" ? scriptOrder(s.nodes) : o === "names" ? s.names!.flatMap((g) => g.keys) : storyOrder(s.nodes),
      frames:
        o === "names"
          ? s.names!.filter((g) => g.keys.length > 1).map((g, i) => ({ id: `n${i}`, title: g.title, keys: g.keys }))
          : s.sceneGroups,
      straight: o === "story" ? mainLine(s.nodes) : null,
    });
  return arrangements.get(o)!;
}

function layoutFor(o: Order, s: Story): Promise<Layout> {
  if (!layouts.has(o)) {
    const { sequence, frames, straight } = arrangementOf(o, s);
    layouts.set(o, layoutGraph(s.nodes, sequence, frames, straight));
  }
  return layouts.get(o)!;
}

/** Nothing of a story: before one is read, and when another game opens. */
const NO_STORY = {
  version: null, nodes: {}, sceneGroups: [], names: null, positions: null, groups: [], visited: new Set<string>(),
  favorites: [], pins: [], evals: {}, varValues: {}, selected: null, edge: null, history: [], hIndex: -1, focusKey: null,
  relayout: false, pendingJump: null,
} satisfies Partial<State>;

// Each load() supersedes earlier ones: layout is async, and a slow load of the
// previous game must not overwrite the one just opened.
let loadGeneration = 0;

export const useStore = create<State>((set, get) => ({
  loading: true,
  library: [],
  version: null,
  nodes: {},
  sceneGroups: [],
  names: null,
  order: ORDERS.find((o) => o === localStorage.getItem("mimir.order")) ?? "story",
  relayout: false,
  positions: null,
  groups: [],
  visited: new Set(),
  favorites: [],
  pins: [],
  evals: {},
  varValues: {},
  varTick: 0,
  panel: (["scenes", "vars"] as const).find((p) => p === localStorage.getItem("mimir.panel")) ?? null,
  lastPanel: localStorage.getItem("mimir.panel.last") === "vars" ? "vars" : "scenes",
  view: "global",
  history: [],
  hIndex: -1,
  depth: 3,
  status: NO_STATUS,
  selected: null,
  edge: null,
  insets: { left: 0, right: 0 },
  follow: true,
  focusTick: 0,
  focusKey: null,
  toast: null,
  pendingJump: null,

  load: async () => {
    const gen = ++loadGeneration;
    const g = await api.story();
    if (gen !== loadGeneration) return;
    arrangements = new Map();
    layouts = new Map();
    if (!g) {
      // No game open, or not exported yet: nothing to draw. (Status comes live.)
      set({ ...NO_STORY, loading: false });
      return;
    }
    const nodes: Record<string, StoryNode> = {};
    for (const n of g.nodes) nodes[n.key] = n;
    const names = nameGroups(nodes);
    const story = { nodes, sceneGroups: g.groups, names };
    const { positions, groups } = await layoutFor(shownOrder({ order: get().order, names }), story);
    if (gen !== loadGeneration) return;
    // A new build of the story may have lost what was picked, asked for or kept in history.
    const { selected, edge, history, hIndex, focusKey } = get();
    const kept = history.filter((k) => nodes[k]);
    set({
      loading: false,
      version: g.version,
      ...story,
      relayout: false,
      positions,
      groups,
      selected: selected && nodes[selected] ? selected : null,
      edge: edge && nodes[edge.from] && nodes[edge.to] ? edge : null,
      focusKey: focusKey && nodes[focusKey] ? focusKey : null,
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
    if (!localStorage.getItem("mimir.jumpNote")) return set({ pendingJump: key });
    try {
      await api.jump(key);
      // Jumping is going to play there: follow the game from it again.
      set({ selected: null, edge: null, follow: true });
    } catch (e) {
      get().notify(t("error.jump", { error: (e as Error).message }), "error");
    }
  },

  answerJump: (go) => {
    const key = get().pendingJump;
    set({ pendingJump: null });
    // The game gone meanwhile: nothing jumped, so the note is not read yet either.
    if (!go || !key || !get().status.connected) return;
    localStorage.setItem("mimir.jumpNote", "read");
    void get().jumpTo(key);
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
        set({ ...NO_STORY, loading: true, follow: true });
        void get().load();
        void get().loadLibrary();
        break;
      case "toast":
        get().notify(m.text, m.level);
        break;
    }
  },

  toggleFavorite: (key) => {
    const next = toggled(get().favorites, key);
    set({ favorites: next });
    api.setList("favorites", next).catch((e) => get().notify(t("error.saveList", { error: (e as Error).message }), "error"));
  },

  togglePin: (path) => {
    const next = toggled(get().pins, path);
    set({ pins: next });
    api.setList("watch", next).catch((e) => get().notify(t("error.saveList", { error: (e as Error).message }), "error"));
  },

  setUnlock: (on) => {
    api.setUnlock(on).catch((e) => get().notify(t("error.setting", { error: (e as Error).message }), "error"));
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
      get().notify(t("error.setVar", { error: (e as Error).message }), "error");
    }
  },

  setPanel: (panel) => {
    localStorage.setItem("mimir.panel", panel ?? "");
    if (panel) localStorage.setItem("mimir.panel.last", panel);
    set(panel ? { panel, lastPanel: panel } : { panel });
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

  // A new order lays the canvas out again (once per order): the old picture stays
  // until the new one is ready; the canvas keeps the scene in view where it was.
  setOrder: async (order) => {
    localStorage.setItem("mimir.order", order);
    set({ order });
    const gen = loadGeneration;
    const pending = layoutFor(shownOrder(get()), get());
    set({ relayout: true });
    const { positions, groups } = await pending;
    if (gen !== loadGeneration || shownOrder(get()) !== shownOrder({ order, names: get().names })) return;
    set({ positions, groups, relayout: false });
  },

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
  followGame: () => {
    const key = get().status.current;
    set({ selected: null, edge: null, follow: true });
    if (key) get().focus(key);
  },
  // An error stays longer: it may say what to do next.
  notify: (text, level = "info") => {
    const id = Date.now();
    set({ toast: { text, level, id } });
    window.setTimeout(
      () => {
        if (get().toast?.id === id) set({ toast: null });
      },
      level === "error" ? 8000 : 4000,
    );
  },
  dismissToast: () => set({ toast: null }),
}));
