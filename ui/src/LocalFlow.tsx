// Local sheet: the node in focus (selected, else the game's current node)
// with `depth` hops of what leads to it and where it leads, laid out top to
// bottom so the branches around it read in one direction.

import { useEffect, useMemo, useState } from "react";
import { Background, MarkerType, ReactFlow, useReactFlow, useViewportStore, type Edge } from "@xyflow/react";
import { edgeStyle, nodeTypes, truncate } from "./Flow";
import { layoutLocal, NODE_H, NODE_W, type Positions } from "./layout";
import type { CardNode } from "./NodeCard";
import { useStore } from "./store";

type Local = { focus: string; depth: number; positions: Positions; keys: string[] };

export function LocalFlow() {
  const nodes = useStore((s) => s.nodes);
  const visited = useStore((s) => s.visited);
  const snapshots = useStore((s) => s.snapshots);
  const current = useStore((s) => s.status.current);
  const selected = useStore((s) => s.selected);
  const depth = useStore((s) => s.depth);
  const select = useStore((s) => s.select);
  const jumpTo = useStore((s) => s.jumpTo);
  const focus = selected ?? current;
  const [local, setLocal] = useState<Local | null>(null);
  const rf = useReactFlow();
  const width = useViewportStore((s) => s.width);
  const height = useViewportStore((s) => s.height);

  useEffect(() => {
    if (!focus || !nodes[focus]) return setLocal(null);
    let alive = true;
    void layoutLocal(nodes, focus, depth).then((l) => alive && setLocal({ ...l, focus, depth }));
    return () => {
      alive = false;
    };
  }, [nodes, focus, depth]);

  // The node in focus in the middle, zoomed out (up to 1:1) far enough to
  // show its neighbourhood: after every refocus, depth change or resize.
  useEffect(() => {
    if (!local || !width || !height) return;
    const ps = Object.values(local.positions);
    const p = local.positions[local.focus];
    const cx = p.x + NODE_W / 2;
    const cy = p.y + NODE_H / 2;
    // Half extents around the focus, so it can sit in the middle.
    const hw = Math.max(...ps.map((q) => Math.max(Math.abs(q.x - p.x), Math.abs(q.x + NODE_W - cx)))) + 40;
    const hh = Math.max(...ps.map((q) => Math.max(Math.abs(q.y - p.y), Math.abs(q.y + NODE_H - cy)))) + 40;
    const zoom = Math.max(0.1, Math.min(1, width / (2 * hw), height / (2 * hh)));
    void rf.setCenter(cx, cy, { zoom, duration: 300 });
  }, [local, width, height, rf]);

  const rfNodes: CardNode[] = useMemo(
    () =>
      (local?.keys ?? []).map((k) => ({
        id: k,
        type: "card",
        position: local!.positions[k],
        width: NODE_W,
        height: NODE_H,
        selected: k === selected,
        draggable: false,
        data: { node: nodes[k], current: k === current, visited: visited.has(k), snapshot: snapshots.has(k), dim: false },
      })),
    [local, nodes, selected, current, visited, snapshots],
  );

  const rfEdges: Edge[] = useMemo(() => {
    const shown = new Set(local?.keys ?? []);
    return [...shown].flatMap((k) =>
      nodes[k].out.flatMap((e, i) =>
        e.to && shown.has(e.to)
          ? [
              {
                id: `${k}->${e.to}#${i}`,
                source: k,
                target: e.to,
                type: "smoothstep",
                ...edgeStyle(e.kind),
                // Few edges here: every branch shows its choice or condition.
                label: e.text ? truncate(e.text, 40) : undefined,
                labelBgPadding: [6, 3] as [number, number],
                labelBgBorderRadius: 4,
                markerEnd: { type: MarkerType.ArrowClosed, width: 14, height: 14 },
              },
            ]
          : [],
      ),
    );
  }, [local, nodes]);

  if (!focus) return <div className="empty">选中一个节点（或启动游戏），这里会以它为中心展开前后的分支</div>;
  if (!local) return null;

  return (
    <ReactFlow
      nodes={rfNodes}
      edges={rfEdges}
      nodeTypes={nodeTypes}
      onNodeClick={(_, n) => select(n.id)}
      onNodeDoubleClick={(_, n) => void jumpTo(n.id)}
      nodesConnectable={false}
      nodesDraggable={false}
      zoomOnDoubleClick={false}
      minZoom={0.1}
      maxZoom={2}
      proOptions={{ hideAttribution: true }}
      forceColorMode="dark"
    >
      <Background gap={32} size={1} />
    </ReactFlow>
  );
}
