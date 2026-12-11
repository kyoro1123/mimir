import { create } from "zustand";
import { api, type GameEntry, type GraphResponse, type LiveMsg, type Status, type StoryNode } from "./api";
import { layoutGraph, type Group, type Positions } from "./layout";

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
  loadLibrary: () => Promise<void>;
  onLive: (m: LiveMsg) => void;
  select: (key: string | null) => void;
  focus: (key: string) => void;
  setFollow: (on: boolean) => void;
  setLive: (open: boolean) => void;
  notify: (text: string, level?: "error" | "info") => void;
};

const emptyStatus: Status = { game: null, connected: false, status: "waiting", current: null, main_menu: false, tainted: false };

export const useStore = create<State>((set, get) => ({
  loading: true,
  library: [],
  build: null,
  nodes: {},
  positions: null,
  groups: [],
  visited: new Set(),
  snapshots: new Set(),
  status: emptyStatus,
  live: false,
  selected: null,
  follow: true,
  focusTick: 0,
  focusKey: null,
  toast: null,

  load: async () => {
    const g: GraphResponse = await api.graph();
    const status: Status = {
      game: g.game,
      connected: g.connected, status: g.status, current: g.current, main_menu: g.main_menu, tainted: g.tainted,
    };
    if (!g.ready) {
      // No game open, or not exported yet: nothing to draw.
      set({ loading: false, status, build: null, nodes: {}, positions: null, groups: [],
        visited: new Set(), snapshots: new Set(), selected: null });
      return;
    }
    const nodes: Record<string, StoryNode> = {};
    for (const n of g.nodes) nodes[n.key] = n;
    const { positions, groups } = await layoutGraph(g.nodes, g.groups);
    set({
      loading: false,
      build: g.build,
      nodes,
      positions,
      groups,
      visited: new Set(g.visited),
      snapshots: new Set(g.snapshots),
      status,
    });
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
        set((s) => ({ status: { ...s.status, current: m.key } }));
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
      case "graph":
        void get().load();
        break;
      case "game":
        // Another game was opened (or the open one removed): start over.
        set({ loading: true, selected: null, follow: true });
        void get().load();
        void get().loadLibrary();
        break;
      case "toast":
        get().notify(m.text, m.level);
        break;
    }
  },

  select: (key) => set({ selected: key }),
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
