import { useCallback, useEffect, useMemo, useRef } from "react";
import {
  Background,
  MarkerType,
  MiniMap,
  ReactFlow,
  useReactFlow,
  type Edge,
  type NodeMouseHandler,
} from "@xyflow/react";
import type { OutEdge, StoryNode } from "./api";
import { NODE_H, NODE_W } from "./layout";
import { NodeCard, type CardNode } from "./NodeCard";
import { SceneFrame, type FrameNode } from "./SceneFrame";
import { useStore } from "./store";

const nodeTypes = { card: NodeCard, scene: SceneFrame };
const FLOW_KINDS = new Set(["seq", "jump", "choice", "condition", "call", "dynamic", "screen", "learned"]);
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

function edgeStyle(kind: OutEdge["kind"], quiet: boolean): Partial<Edge> {
  const style = kindStyle(kind);
  return quiet ? { ...style, className: `${style.className} e-back` } : style;
}

function kindStyle(kind: OutEdge["kind"]): Partial<Edge> {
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

function truncate(s: string, n: number) {
  return s.length > n ? s.slice(0, n - 1) + "…" : s;
}

export function Flow() {
  const nodes = useStore((s) => s.nodes);
  const positions = useStore((s) => s.positions);
  const groups = useStore((s) => s.groups);
  const rank = useStore((s) => s.rank);
  const visited = useStore((s) => s.visited);
  const snapshots = useStore((s) => s.snapshots);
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
    const frames: FrameNode[] = groups.map((g) => ({
      id: g.id,
      type: "scene",
      position: { x: g.x, y: g.y },
      width: g.w,
      height: g.h,
      draggable: false,
      selectable: false,
      focusable: false,
      zIndex: -1,
      data: { title: g.title, count: g.keys.length, active: current !== null && g.keys.includes(current), dim: g.keys.every(isDim) },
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
        snapshot: snapshots.has(n.key),
        dim: isDim(n.key),
      },
    }));
    return [...frames, ...cards];
  }, [nodes, positions, groups, visited, snapshots, current, selected, dist]);

  const rfEdges: Edge[] = useMemo(() => {
    const out: Edge[] = [];
    for (const n of Object.values(nodes)) {
      n.out.forEach((e, i) => {
        if (!e.to || !nodes[e.to]) return;
        const focusEdge = n.key === current || n.key === selected;
        // Back edges (to an earlier scene: a room returning to its map, a retry)
        // stay faint unless they touch the scene in focus, so the forward story
        // reads clearly (VEIL: keep back edges apart from the forward flow).
        const back = rank[e.to] < rank[n.key];
        const quiet = back && !focusEdge && e.to !== current && e.to !== selected;
        const far =
          current !== null &&
          ((dist.get(n.key) ?? Infinity) > NEAR_HOPS || (dist.get(e.to) ?? Infinity) > NEAR_HOPS);
        out.push({
          id: `${n.key}->${e.to}#${i}`,
          source: n.key,
          target: e.to,
          type: "smoothstep",
          ...edgeStyle(e.kind, quiet),
          label: focusEdge && e.text ? truncate(e.text, 48) : undefined,
          labelBgPadding: [6, 3],
          labelBgBorderRadius: 4,
          animated: n.key === current && (e.kind === "choice" || e.kind === "condition" || e.kind === "screen"),
          markerEnd: { type: MarkerType.ArrowClosed, width: 14, height: 14 },
          style: far ? { opacity: 0.15 } : undefined,
          zIndex: focusEdge ? 10 : 0,
        });
      });
    }
    return out;
  }, [nodes, current, selected, dist, rank]);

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
      forceColorMode="dark"
    >
      <Background gap={32} size={1} />
      <MiniMap
        pannable
        zoomable
        nodeColor={(n) => {
          if (n.type === "scene") return "transparent";
          const d = n.data as unknown as { current: boolean; visited: boolean };
          return d.current ? "#f5b942" : d.visited ? "#5b8def" : "#3a3f4b";
        }}
        maskColor="rgba(10,12,16,0.7)"
      />
    </ReactFlow>
  );
}
