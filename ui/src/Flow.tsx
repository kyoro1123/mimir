// The whole map: every scene where the global layout put it, in its frame.
// Follows the game, brings into view what is asked for elsewhere, and keeps
// the scene in view where it was when the layout changes.

import { useCallback, useEffect, useMemo, useRef } from "react";
import { Background, MiniMap, ReactFlow, useReactFlow, useViewportStore, type Edge, type NodeMouseHandler } from "@xyflow/react";
import type { StoryNode } from "./api";
import { CANVAS, HUES, line, lineLabel, useFocusRequest, useHighlight, useHues } from "./canvas";
import { FLOW_KINDS, NODE_H, NODE_W } from "./layout";
import { COMPACT_BELOW, type CardNode } from "./NodeCard";
import type { FrameNode } from "./SceneFrame";
import { useStore } from "./store";

const NEAR_HOPS = 2;

/** Hop distance from `start` over flow edges, both directions, up to `max`. */
function hops(nodes: Record<string, StoryNode>, start: string | null, max: number): Map<string, number> {
  const dist = new Map<string, number>();
  if (!start || !nodes[start]) return dist;
  const adj = new Map<string, string[]>();
  const link = (a: string, b: string) => {
    if (!adj.has(a)) adj.set(a, []);
    adj.get(a)!.push(b);
  };
  for (const n of Object.values(nodes))
    for (const e of n.out)
      if (e.to && FLOW_KINDS.has(e.kind)) {
        link(n.key, e.to);
        link(e.to, n.key);
      }
  dist.set(start, 0);
  let frontier = [start];
  for (let d = 1; d <= max && frontier.length; d++) {
    const next: string[] = [];
    for (const k of frontier)
      for (const m of adj.get(k) ?? [])
        if (!dist.has(m)) {
          dist.set(m, d);
          next.push(m);
        }
    frontier = next;
  }
  return dist;
}

export function Flow() {
  const nodes = useStore((s) => s.nodes);
  const positions = useStore((s) => s.positions);
  const groups = useStore((s) => s.groups);
  const visited = useStore((s) => s.visited);
  const current = useStore((s) => s.status.current);
  const selected = useStore((s) => s.selected);
  const follow = useStore((s) => s.follow);
  const select = useStore((s) => s.select);
  const setFollow = useStore((s) => s.setFollow);
  const jumpTo = useStore((s) => s.jumpTo);
  const rf = useReactFlow();

  const edge = useStore((s) => s.edge);
  const insets = useStore((s) => s.insets);
  const pickEdge = useStore((s) => s.pickEdge);
  const dist = useMemo(() => hops(nodes, current, NEAR_HOPS + 1), [nodes, current]);
  const lit = useHighlight(nodes, selected, edge);
  const hues = useHues();

  const rfNodes: (CardNode | FrameNode)[] = useMemo(() => {
    if (!positions) return [];
    // Something picked: everything else steps back. Otherwise: what is far from the game's position.
    const isDim = (k: string) => (lit ? !lit.node(k) : current !== null && (dist.get(k) ?? Infinity) > NEAR_HOPS);
    // Frames first: React Flow paints later nodes on top.
    const frames: FrameNode[] = groups.map((g, i) => ({
      id: g.id,
      type: "scene",
      position: { x: g.x, y: g.y },
      width: g.w,
      height: g.h,
      draggable: false,
      selectable: false,
      focusable: false,
      zIndex: -1,
      data: {
        title: g.title,
        count: g.keys.length,
        hue: HUES[i % HUES.length],
        active: current !== null && g.keys.includes(current),
        dim: g.keys.every(isDim),
      },
    }));
    const cards: CardNode[] = Object.values(nodes).map((n) => ({
      id: n.key,
      type: "card",
      position: positions[n.key] ?? { x: 0, y: 0 },
      width: NODE_W,
      height: NODE_H,
      selected: n.key === selected,
      draggable: false,
      data: {
        node: n,
        current: n.key === current,
        visited: visited.has(n.key),
        dim: isDim(n.key),
        hue: hues.get(n.key) ?? null,
      },
    }));
    return [...frames, ...cards];
  }, [nodes, positions, groups, visited, current, selected, dist, lit, hues]);

  const width = useViewportStore((s) => s.width);
  const height = useViewportStore((s) => s.height);

  // A connection that cannot fit across the window at the farthest zoom still
  // showing pictures is drawn only when asked about: picked, or leaving where
  // the game is. A big story's map is tens of thousands of px across, and lines
  // spanning it say little while making every pan and pointer move crawl.
  const longEdge = (width || innerWidth) / COMPACT_BELOW;

  // Zooming out stops once the whole story fits the window, however big it is.
  const minZoom = useMemo(() => {
    const ps = Object.values(positions ?? {});
    if (!ps.length) return 0.05;
    const w = Math.max(...ps.map((p) => p.x)) - Math.min(...ps.map((p) => p.x)) + NODE_W;
    const h = Math.max(...ps.map((p) => p.y)) - Math.min(...ps.map((p) => p.y)) + NODE_H;
    return Math.min(0.05, (0.8 * (width || innerWidth)) / w, (0.8 * (height || innerHeight)) / h);
  }, [positions, width, height]);

  const rfEdges: Edge[] = useMemo(() => {
    const out: Edge[] = [];
    for (const n of Object.values(nodes)) {
      n.out.forEach((e, i) => {
        if (!e.to || !nodes[e.to]) return;
        const on = lit ? lit.edge(n.key, e.to) : n.key === current;
        const a = positions?.[n.key];
        const b = positions?.[e.to];
        if (!on && a && b && Math.hypot(b.x - a.x, b.y - a.y) > longEdge) return;
        // Words only on the one line clicked: labels on many lines at once pile up.
        const told = edge !== null && edge.from === n.key && edge.to === e.to;
        const far = lit
          ? !on
          : current !== null &&
            ((dist.get(n.key) ?? Infinity) > NEAR_HOPS || (dist.get(e.to) ?? Infinity) > NEAR_HOPS);
        out.push({
          ...line(n.key, e, i),
          // Faded lines are not worth a click: leaving them out of hit tests keeps pointer moves cheap.
          className: `e-${e.kind}${lit && on ? " lit" : ""}${far ? " far" : ""}`,
          label: told ? lineLabel(e, 48) : undefined,
          animated: n.key === current && (e.kind === "choice" || e.kind === "condition" || e.kind === "screen"),
          style: far ? { opacity: lit ? 0.06 : 0.15 } : undefined,
        });
      });
    }
    return out;
  }, [nodes, positions, current, dist, lit, edge, longEdge]);

  // Center on a node with a short animation, keeping the user's zoom.
  const centerOn = useCallback(
    (key: string) => {
      const p = positions?.[key];
      if (!p) return;
      const zoom = Math.max(rf.getZoom(), 0.6);
      // The middle of what the floating panels leave visible.
      const shift = (insets.right - insets.left) / (2 * zoom);
      void rf.setCenter(p.x + NODE_W / 2 + shift, p.y + NODE_H / 2, { zoom, duration: 400 });
    },
    [positions, rf, insets],
  );

  // Bring a node into view, moving only if it is not already in the clear part
  // of the canvas: a map that shifts on every step is hard to read. Asked for
  // (search, the panel, the drawer...), it is also brought close enough to show
  // its picture; following the game never changes the zoom the user chose.
  const reveal = useCallback(
    (key: string, asked: boolean) => {
      const p = positions?.[key];
      if (!p) return;
      const { x, y, zoom } = rf.getViewport();
      const left = p.x * zoom + x;
      const top = p.y * zoom + y;
      const m = 24;
      const inside =
        left >= insets.left + m &&
        left + NODE_W * zoom <= width - insets.right - m &&
        top >= m &&
        top + NODE_H * zoom <= height - m;
      if (!inside || (asked && zoom < COMPACT_BELOW)) centerOn(key);
    },
    [positions, rf, insets, width, height, centerOn],
  );

  // A new layout (another order, a new version of the story) moves every scene:
  // the one being looked at stays where it was on screen, so the view does not
  // land somewhere unrelated. That is the picked scene, else the game's, else
  // whatever was nearest the middle.
  const laidOut = useRef(positions);
  useEffect(() => {
    const before = laidOut.current;
    laidOut.current = positions;
    if (!before || !positions || before === positions) return;
    const { x, y, zoom } = rf.getViewport();
    const s = useStore.getState();
    let key = [s.selected, s.status.current].find((k) => k && before[k] && positions[k]);
    if (!key) {
      const cx = (insets.left + width - insets.right) / 2 / zoom - x / zoom;
      const cy = height / 2 / zoom - y / zoom;
      let best = Infinity;
      for (const [k, p] of Object.entries(before)) {
        const d = (p.x - cx) ** 2 + (p.y - cy) ** 2;
        if (positions[k] && d < best) [best, key] = [d, k];
      }
    }
    if (!key) return;
    const a = before[key];
    const b = positions[key];
    void rf.setViewport({ x: x + (a.x - b.x) * zoom, y: y + (a.y - b.y) * zoom, zoom });
  }, [positions, rf, insets, width, height]);

  // Follow the game: its node comes into view when it moves on.
  const lastCentered = useRef<string | null>(null);
  useEffect(() => {
    if (!follow || !current || !positions) return;
    if (lastCentered.current === current) return;
    lastCentered.current = current;
    reveal(current, false);
  }, [follow, current, positions, reveal]);

  // Re-arm when follow is turned back on.
  useEffect(() => {
    if (follow) lastCentered.current = null;
  }, [follow]);


  // Focus requests from outside the canvas: the node comes into view.
  const centerRef = useRef(centerOn);
  centerRef.current = centerOn;
  useFocusRequest((key) => reveal(key, true));

  // On mounting, the node in focus in the middle. After that, when the clear
  // part of the canvas moves (a panel opens or closes, the window resizes),
  // the view moves with it: what was in the middle stays there, and a view the
  // user panned somewhere is not pulled back to the node.
  const midX = (insets.left + width - insets.right) / 2;
  const midY = height / 2;
  const lastMid = useRef<{ x: number; y: number } | null>(null);
  useEffect(() => {
    if (!width) return;
    const last = lastMid.current;
    lastMid.current = { x: midX, y: midY };
    if (!last) {
      const k = useStore.getState().selected ?? useStore.getState().status.current;
      if (k) centerRef.current(k);
    } else if (last.x !== midX || last.y !== midY) {
      const v = rf.getViewport();
      void rf.setViewport({ ...v, x: v.x + midX - last.x, y: v.y + midY - last.y }, { duration: 200 });
    }
  }, [midX, midY, width, rf]);

  const onNodeClick: NodeMouseHandler<CardNode | FrameNode> = useCallback(
    (_, n) => select(n.type === "card" ? n.id : null),
    [select],
  );
  const onNodeDoubleClick: NodeMouseHandler<CardNode | FrameNode> = useCallback(
    (_, n) => {
      if (n.type === "card") void jumpTo(n.id);
    },
    [jumpTo],
  );

  if (!positions) return null;

  return (
    <ReactFlow
      {...CANVAS}
      nodes={rfNodes}
      edges={rfEdges}
      onNodeClick={onNodeClick}
      onNodeDoubleClick={onNodeDoubleClick}
      onEdgeClick={(_, e) => pickEdge({ from: e.source, to: e.target })}
      onPaneClick={() => select(null)}
      onMoveStart={(event) => {
        // A user pan/zoom (event is set) pauses follow mode.
        if (event) setFollow(false);
      }}
      onlyRenderVisibleElements
      minZoom={minZoom}
      defaultViewport={{ x: 0, y: 0, zoom: 0.8 }}
      fitView={!current}
    >
      <Background gap={32} size={1} />
      <MiniMap
        pannable
        zoomable
        style={{ width: 240, height: 170, marginRight: insets.right + 12 }}
        nodeClassName={(n) => {
          if (n.type === "scene") return "mm-scene";
          const d = n.data as unknown as { current: boolean; visited: boolean };
          if (d.current) return "mm-current";
          if (n.selected) return "mm-selected";
          return d.visited ? "mm-visited" : "mm-node";
        }}
      />
    </ReactFlow>
  );
}
