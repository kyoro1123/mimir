// Global layered layout with ELK, computed once per graph in a web worker.
// Only flow edges shape the layout; annotation edges (ref / shared / learned)
// are drawn on top without moving anything, so positions stay stable.

import ELK from "elkjs/lib/elk-api.js";
import elkWorkerUrl from "elkjs/lib/elk-worker.min.js?url";
import type { StoryNode } from "./api";

export const NODE_W = 220;
export const NODE_H = 168;

export type Positions = Record<string, { x: number; y: number }>;

const LAYOUT_KINDS = new Set(["seq", "jump", "choice", "condition", "call", "dynamic"]);

const elk = new ELK({ workerUrl: elkWorkerUrl });

export async function layoutGraph(nodes: StoryNode[]): Promise<Positions> {
  const keys = new Set(nodes.map((n) => n.key));
  const edges = nodes.flatMap((n) =>
    n.out
      .filter((e) => e.to && keys.has(e.to) && LAYOUT_KINDS.has(e.kind) && e.to !== n.key)
      .map((e, i) => ({ id: `${n.key}->${e.to}#${i}`, sources: [n.key], targets: [e.to as string] })),
  );
  const res = await elk.layout({
    id: "root",
    layoutOptions: {
      "elk.algorithm": "layered",
      "elk.direction": "DOWN",
      "elk.layered.spacing.nodeNodeBetweenLayers": "80",
      "elk.spacing.nodeNode": "40",
      "elk.spacing.componentComponent": "120",
      "elk.layered.nodePlacement.strategy": "BRANDES_KOEPF",
      "elk.layered.crossingMinimization.strategy": "LAYER_SWEEP",
      "elk.separateConnectedComponents": "true",
    },
    children: nodes.map((n) => ({ id: n.key, width: NODE_W, height: NODE_H })),
    edges,
  });
  const pos: Positions = {};
  for (const c of res.children ?? []) pos[c.id] = { x: c.x ?? 0, y: c.y ?? 0 };
  return pos;
}
