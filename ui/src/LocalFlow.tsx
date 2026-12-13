// Local sheet: the node in focus (selected, else where the game is) with
// `depth` hops of what leads to it and where it leads, laid out top to bottom
// so the branches around it read in one direction.
//
// The game moving on inside the sheet does not redraw it: the current node
// just lights up where it is. Only once the game leaves the sheet (or 「当前」
// asks for it) does the sheet redraw around where the game is.

import { useEffect, useMemo, useState } from "react";
import { Background, MarkerType, ReactFlow, useReactFlow, useViewportStore, type Edge } from "@xyflow/react";
import { edgeLabel, nodeTypes, useHighlight, useHues } from "./Flow";
import { layoutLocal, NODE_H, NODE_W, type Positions } from "./layout";
import type { CardNode } from "./NodeCard";
import { arrangementOf, shownOrder, useStore } from "./store";
import { useT } from "./i18n";

type Local = { focus: string; depth: number; positions: Positions; keys: string[] };

export function LocalFlow() {
  const t = useT();
  const nodes = useStore((s) => s.nodes);
  const visited = useStore((s) => s.visited);
  const current = useStore((s) => s.status.current);
  const selected = useStore((s) => s.selected);
  const depth = useStore((s) => s.depth);
  const order = useStore(shownOrder);
  const select = useStore((s) => s.select);
  const edge = useStore((s) => s.edge);
  const pickEdge = useStore((s) => s.pickEdge);
  const insets = useStore((s) => s.insets);
  // The sheet is already centred on the selected node: only a picked connection lights up here.
  const lit = useHighlight(nodes, null, edge);
  const hues = useHues();
  const jumpTo = useStore((s) => s.jumpTo);
  const focusTick = useStore((s) => s.focusTick);
  const focusKey = useStore((s) => s.focusKey);
  const [local, setLocal] = useState<Local | null>(null);
  const follow = useStore((s) => s.follow);
  const [anchor, setAnchor] = useState(current);
  useEffect(() => {
    if (follow && current && !local?.keys.includes(current)) setAnchor(current);
  }, [follow, current, local]);
  useEffect(() => {
    if (focusKey) setAnchor(focusKey);
  }, [focusTick, focusKey]);
  const focus = selected ?? anchor;
  const rf = useReactFlow();
  const width = useViewportStore((s) => s.width);
  const height = useViewportStore((s) => s.height);

  useEffect(() => {
    if (!focus || !nodes[focus]) return setLocal(null);
    let alive = true;
    const arranged = arrangementOf(order, useStore.getState());
    void layoutLocal(nodes, focus, depth, arranged).then((l) => alive && setLocal({ ...l, focus, depth }));
    return () => {
      alive = false;
    };
  }, [nodes, focus, depth, order]);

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
    // Fit into what the floating panels leave visible, and center there.
    const clear = width - insets.left - insets.right;
    const zoom = Math.max(0.1, Math.min(1, clear / (2 * hw), height / (2 * hh)));
    void rf.setCenter(cx + (insets.right - insets.left) / (2 * zoom), cy, { zoom, duration: 300 });
  }, [local, width, height, insets, rf]);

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
        data: { node: nodes[k], current: k === current, visited: visited.has(k), dim: lit ? !lit.node(k) : false, hue: hues.get(k) ?? null },
      })),
    [local, nodes, selected, current, visited, lit, hues],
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
                type: "default",
                className: `e-${e.kind}${lit?.edge(k, e.to) ? " lit" : ""}`,
                // Few edges here: every branch shows its choice or condition.
                label: edgeLabel(e, 40),
                style: lit && !lit.edge(k, e.to) ? { opacity: 0.1 } : undefined,
                labelBgPadding: [8, 4] as [number, number],
                labelBgBorderRadius: 10,
                markerEnd: { type: MarkerType.ArrowClosed, width: 12, height: 12 },
              },
            ]
          : [],
      ),
    );
  }, [local, nodes, lit]);

  if (!focus) return <div className="empty">{t("view.pick")}</div>;
  if (!local) return null;

  return (
    <ReactFlow
      nodes={rfNodes}
      edges={rfEdges}
      nodeTypes={nodeTypes}
      onNodeClick={(_, n) => select(n.id)}
      onNodeDoubleClick={(_, n) => void jumpTo(n.id)}
      onEdgeClick={(_, e) => pickEdge({ from: e.source, to: e.target })}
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
