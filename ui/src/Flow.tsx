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
import type { OutEdge, StoryNode } from "./api";
import { FLOW_KINDS, NODE_H, NODE_W } from "./layout";
import { NodeCard, type CardNode } from "./NodeCard";
import { SceneFrame, type FrameNode } from "./SceneFrame";
import { useStore } from "./store";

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

/** Scene groups take turns through these hues, like the branches of a mind map. */
const HUES = [220, 160, 280, 30, 190, 340, 100, 250];

export function edgeStyle(kind: OutEdge["kind"]): Partial<Edge> {
  switch (kind) {
    case "choice":
      return { className: "e-choice" };
    case "condition":
      return { className: "e-condition" };
    case "screen":
      return { className: "e-screen" };
    case "dynamic":
      return { className: "e-dynamic" };
    case "ref":
      return { className: "e-ref" };
    case "shared":
      return { className: "e-shared" };
    case "learned":
      return { className: "e-learned" };
    default:
      return { className: "e-flow" };
  }
}

export function truncate(s: string, n: number) {
  return s.length > n ? s.slice(0, n - 1) + "…" : s;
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

  const dist = useMemo(() => hops(nodes, current, NEAR_HOPS + 1), [nodes, current]);

  const rfNodes: (CardNode | FrameNode)[] = useMemo(() => {
    if (!positions) return [];
    const isDim = (k: string) => current !== null && (dist.get(k) ?? Infinity) > NEAR_HOPS;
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
      },
    }));
    return [...frames, ...cards];
  }, [nodes, positions, groups, visited, current, selected, dist]);

  const rfEdges: Edge[] = useMemo(() => {
    const out: Edge[] = [];
    for (const n of Object.values(nodes)) {
      n.out.forEach((e, i) => {
        if (!e.to || !nodes[e.to]) return;
        const focusEdge = n.key === current || n.key === selected;
        const far =
          current !== null &&
          ((dist.get(n.key) ?? Infinity) > NEAR_HOPS || (dist.get(e.to) ?? Infinity) > NEAR_HOPS);
        out.push({
          id: `${n.key}->${e.to}#${i}`,
          source: n.key,
          target: e.to,
          type: "default",
          ...edgeStyle(e.kind),
          label: focusEdge && e.text ? truncate(e.text, 48) : undefined,
          labelBgPadding: [8, 4],
          labelBgBorderRadius: 10,
          animated: n.key === current && (e.kind === "choice" || e.kind === "condition" || e.kind === "screen"),
          markerEnd: { type: MarkerType.ArrowClosed, width: 12, height: 12 },
          style: far ? { opacity: 0.15 } : undefined,
          zIndex: focusEdge ? 10 : 0,
        });
      });
    }
    return out;
  }, [nodes, current, selected, dist]);

  // Center on a node with a short animation, keeping the user's zoom.
  const centerOn = useCallback(
    (key: string) => {
      const p = positions?.[key];
      if (!p) return;
      const zoom = Math.max(rf.getZoom(), 0.6);
      void rf.setCenter(p.x + NODE_W / 2, p.y + NODE_H / 2, { zoom, duration: 400 });
    },
    [positions, rf],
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

  // Keep the node in focus in the middle whenever the canvas changes size
  // (mounting, a panel or the details opening or closing).
  const width = useViewportStore((s) => s.width);
  const height = useViewportStore((s) => s.height);
  useEffect(() => {
    const k = useStore.getState().selected ?? useStore.getState().status.current;
    if (width && k) centerOn(k);
  }, [width, height, centerOn]);

  // Explicit focus requests (drawer links, "locate" button).
  useEffect(() => {
    if (focusKey) centerOn(focusKey);
  }, [focusTick, focusKey, centerOn]);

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
    >
      <Background gap={32} size={1} />
      <MiniMap
        pannable
        zoomable
        nodeClassName={(n) => {
          if (n.type === "scene") return "mm-scene";
          const d = n.data as unknown as { current: boolean; visited: boolean };
          return d.current ? "mm-current" : d.visited ? "mm-visited" : "mm-node";
        }}
      />
    </ReactFlow>
  );
}
