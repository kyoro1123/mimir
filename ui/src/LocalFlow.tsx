// Local sheet: the node in focus (selected, else the game's current node)
// with `depth` hops of what leads to it and where it leads, laid out top to
// bottom so the branches around it read in one direction.

import { useEffect, useMemo, useState } from "react";
import { Background, MarkerType, ReactFlow, type Edge } from "@xyflow/react";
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

  useEffect(() => {
    if (!focus || !nodes[focus]) return setLocal(null);
    let alive = true;
    void layoutLocal(nodes, focus, depth).then((l) => alive && setLocal({ ...l, focus, depth }));
    return () => {
      alive = false;
    };
  }, [nodes, focus, depth]);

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
      key={`${local.focus}/${local.depth}`} // a new focus fits the view again
      nodes={rfNodes}
      edges={rfEdges}
      nodeTypes={nodeTypes}
      onNodeClick={(_, n) => select(n.id)}
      onNodeDoubleClick={(_, n) => void jumpTo(n.id)}
      nodesConnectable={false}
      nodesDraggable={false}
      zoomOnDoubleClick={false}
      fitView
      fitViewOptions={{ padding: 0.15, maxZoom: 1 }}
      minZoom={0.1}
      maxZoom={2}
      proOptions={{ hideAttribution: true }}
      forceColorMode="dark"
    >
      <Background gap={32} size={1} />
    </ReactFlow>
  );
}
