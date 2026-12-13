import { useCallback, useEffect, useMemo, useRef } from "react";
import {
  Background,
  MarkerType,
  MiniMap,
  ReactFlow,
  useReactFlow,
  useViewportStore,
  type Edge,
  type NodeMouseHandler,
} from "@xyflow/react";
import type { OutEdge, Step, StoryNode } from "./api";
import { FLOW_KINDS, NODE_H, NODE_W } from "./layout";
import { COMPACT_BELOW, NodeCard, type CardNode } from "./NodeCard";
import { SceneFrame, type FrameNode } from "./SceneFrame";
import { useStore, type Link } from "./store";

export const nodeTypes = { card: NodeCard, scene: SceneFrame };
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

/**
 * What stays lit while something is picked: a connection and its two ends, or
 * a node, its neighbours and the connections between them. null: nothing picked.
 */
export function useHighlight(nodes: Record<string, StoryNode>, selected: string | null, edge: Link | null) {
  return useMemo(() => {
    if (edge) return { node: (k: string) => k === edge.from || k === edge.to, edge: (a: string, b: string) => a === edge.from && b === edge.to };
    if (!selected || !nodes[selected]) return null;
    const near = new Set([selected]);
    for (const n of Object.values(nodes))
      for (const e of n.out)
        if (e.to && nodes[e.to]) {
          if (n.key === selected) near.add(e.to);
          if (e.to === selected) near.add(n.key);
        }
    return { node: (k: string) => near.has(k), edge: (a: string, b: string) => a === selected || b === selected };
  }, [nodes, selected, edge]);
}

/** Scene groups take turns through these hues, like the branches of a mind map. */
const HUES = [220, 160, 280, 30, 190, 340, 100, 250];

/** Each node's scene group hue. */
export function useHues(): Map<string, number> {
  const groups = useStore((s) => s.groups);
  return useMemo(() => new Map(groups.flatMap((g, i) => g.keys.map((k) => [k, HUES[i % HUES.length]] as const))), [groups]);
}

/** Text as the player reads it: without Ren'Py's text tags (`{w=0.5}`, `{b}…{/b}`); `{{` is a brace. */
export function plain(s: string) {
  return s.replace(/\{\{|\{[^{}]*\}/g, (m) => (m === "{{" ? "{" : ""));
}

function truncate(s: string, n: number) {
  return s.length > n ? s.slice(0, n - 1) + "…" : s;
}

/** A call to one of the game's own functions: its name says little, the rule is in its body. */
const GAME_CALL = /(?<![\w.])(?!(?:len|not|and|or|in|is)\b)[A-Za-z_]\w*\s*\(/;

/** What an edge says on the canvas: each step's words, the choice the player
 *  makes or a condition that reads plainly. Conditions behind the game's own
 *  functions, and else branches, say nothing worth the room. */
export function edgeLabel(e: OutEdge, max: number): string | undefined {
  const steps: Step[] = e.steps?.length
    ? e.steps
    : e.kind === "condition"
      ? [{ kind: "condition", text: null, cond: e.text === "else" ? null : e.text }]
      : [{ kind: "choice", text: e.text, cond: null }];
  const words = steps.flatMap((s) =>
    s.kind === "condition" ? (s.cond && !GAME_CALL.test(s.cond) ? [s.cond] : []) : s.text ? [plain(s.text)] : [],
  );
  // Steps tell the first way; more ways to the same scene are left to the details.
  const more = e.text?.includes(" / ") ? " / …" : "";
  return words.length ? truncate(words.join(" → "), max - more.length) + more : undefined;
}

export function Flow() {
  const nodes = useStore((s) => s.nodes);
  const positions = useStore((s) => s.positions);
  const groups = useStore((s) => s.groups);
  const visited = useStore((s) => s.visited);
  const current = useStore((s) => s.status.current);
  const selected = useStore((s) => s.selected);
  const follow = useStore((s) => s.follow);
  const focusTick = useStore((s) => s.focusTick);
  const focusKey = useStore((s) => s.focusKey);
  const select = useStore((s) => s.select);
  const setFollow = useStore((s) => s.setFollow);
  const jumpTo = useStore((s) => s.jumpTo);
  const rf = useReactFlow();

  const edge = useStore((s) => s.edge);
  const insets = useStore((s) => s.insets);
  const selectEdge = useStore((s) => s.selectEdge);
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

  const rfEdges: Edge[] = useMemo(() => {
    const out: Edge[] = [];
    for (const n of Object.values(nodes)) {
      n.out.forEach((e, i) => {
        if (!e.to || !nodes[e.to]) return;
        const on = lit ? lit.edge(n.key, e.to) : n.key === current;
        const a = positions?.[n.key];
        const b = positions?.[e.to];
        if (!on && a && b && Math.hypot(b.x - a.x, b.y - a.y) > longEdge) return;
        // Words only on the connection asked about (a picked one, or the ways out of
        // where the game is): a selected node's many edges would stack their labels.
        const told = edge ? edge.from === n.key && edge.to === e.to : !lit && n.key === current;
        const far = lit
          ? !on
          : current !== null &&
            ((dist.get(n.key) ?? Infinity) > NEAR_HOPS || (dist.get(e.to) ?? Infinity) > NEAR_HOPS);
        out.push({
          id: `${n.key}->${e.to}#${i}`,
          source: n.key,
          target: e.to,
          type: "default",
          // Faded lines are not worth a click: leaving them out of hit tests keeps pointer moves cheap.
          className: `e-${e.kind}${lit && on ? " lit" : ""}${far ? " far" : ""}`,
          label: told ? edgeLabel(e, 48) : undefined,
          labelBgPadding: [8, 4],
          labelBgBorderRadius: 10,
          animated: n.key === current && (e.kind === "choice" || e.kind === "condition" || e.kind === "screen"),
          markerEnd: { type: MarkerType.ArrowClosed, width: 12, height: 12 },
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

  // Follow the game: center whenever the current node changes.
  const lastCentered = useRef<string | null>(null);
  useEffect(() => {
    if (!follow || !current || !positions) return;
    if (lastCentered.current === current) return;
    lastCentered.current = current;
    centerOn(current);
  }, [follow, current, positions, centerOn]);

  // Re-arm when follow is turned back on.
  useEffect(() => {
    if (follow) lastCentered.current = null;
  }, [follow]);

  // Keep the node in focus in the middle whenever the clear part of the canvas
  // changes (mounting, a resize, a panel or the details opening or closing).
  useEffect(() => {
    const k = useStore.getState().selected ?? useStore.getState().status.current;
    if (width && k) centerOn(k);
  }, [width, height, centerOn]);

  // Explicit focus requests (drawer links, "locate" button).
  // Only on a new request: a panel opening must not pull the view back to an old one.
  const centerRef = useRef(centerOn);
  centerRef.current = centerOn;
  useEffect(() => {
    if (focusKey) centerRef.current(focusKey);
  }, [focusTick, focusKey]);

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
      nodes={rfNodes}
      edges={rfEdges}
      nodeTypes={nodeTypes}
      onNodeClick={onNodeClick}
      onNodeDoubleClick={onNodeDoubleClick}
      onEdgeClick={(_, e) => selectEdge({ from: e.source, to: e.target })}
      onPaneClick={() => select(null)}
      onMoveStart={(event) => {
        // A user pan/zoom (event is set) pauses follow mode.
        if (event) setFollow(false);
      }}
      nodesConnectable={false}
      nodesDraggable={false}
      zoomOnDoubleClick={false}
      onlyRenderVisibleElements
      minZoom={0.05}
      maxZoom={2}
      defaultViewport={{ x: 0, y: 0, zoom: 0.8 }}
      fitView={!current}
      proOptions={{ hideAttribution: true }}
      forceColorMode="dark"
    >
      <Background gap={32} size={1} />
      <MiniMap
        pannable
        zoomable
        style={{ width: 200, height: 140, marginRight: insets.right + 12 }}
        nodeClassName={(n) => {
          if (n.type === "scene") return "mm-scene";
          const d = n.data as unknown as { current: boolean; visited: boolean };
          return d.current ? "mm-current" : d.visited ? "mm-visited" : "mm-node";
        }}
      />
    </ReactFlow>
  );
}
