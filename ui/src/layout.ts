// Global layered layout with ELK, computed once per graph in a web worker.
//
// Labels from the same source file form a scene group: a frame laid out as one
// compound node (ELK hierarchyHandling INCLUDE_CHILDREN), so related scenes -
// minigame outcomes, a conversation's branches - stay together instead of being
// scattered over the canvas. Flow edges and shared-scene calls shape the
// layout; weak annotations (ref / learned) are drawn on top without moving
// anything, so positions stay stable as the player learns new edges.

import ELK, { type ElkExtendedEdge, type ElkNode } from "elkjs/lib/elk-api.js";
import elkWorkerUrl from "elkjs/lib/elk-worker.min.js?url";
import type { StoryNode } from "./api";

export const NODE_W = 220;
export const NODE_H = 168;
const GROUP_PAD_TOP = 44;

export type Positions = Record<string, { x: number; y: number }>;
export type Group = { id: string; title: string; x: number; y: number; w: number; h: number; keys: string[] };
export type Layout = { positions: Positions; groups: Group[] };

const LAYOUT_KINDS = new Set(["seq", "jump", "choice", "condition", "call", "dynamic", "shared"]);

const elk = new ELK({ workerUrl: elkWorkerUrl });

export function groupTitle(file: string): string {
  const base = file.split("/").pop() ?? file;
  return base.replace(/\.rpy$/, "").replace(/_/g, " ");
}

export async function layoutGraph(nodes: StoryNode[]): Promise<Layout> {
  const keys = new Set(nodes.map((n) => n.key));

  // Scene groups: files with at least two labels in the graph.
  const byFile = new Map<string, string[]>();
  for (const n of nodes) if (n.group) byFile.set(n.group, [...(byFile.get(n.group) ?? []), n.key]);
  const groupOf = new Map<string, string>();
  for (const [file, ks] of byFile) if (ks.length > 1) ks.forEach((k) => groupOf.set(k, "g:" + file));

  const leaf = (n: StoryNode): ElkNode => ({ id: n.key, width: NODE_W, height: NODE_H });
  const groups = new Map<string, ElkNode>();
  const top: ElkNode[] = [];
  for (const n of nodes) {
    const gid = groupOf.get(n.key);
    if (!gid) {
      top.push(leaf(n));
      continue;
    }
    let g = groups.get(gid);
    if (!g) {
      g = {
        id: gid,
        layoutOptions: { "elk.padding": `[top=${GROUP_PAD_TOP},left=16,bottom=16,right=16]` },
        children: [],
        edges: [],
      };
      groups.set(gid, g);
      top.push(g);
    }
    g.children!.push(leaf(n));
  }

  // An edge lives in the lowest container holding both ends.
  const rootEdges: ElkExtendedEdge[] = [];
  const seen = new Set<string>();
  for (const n of nodes)
    for (const e of n.out) {
      if (!e.to || !keys.has(e.to) || e.to === n.key || !LAYOUT_KINDS.has(e.kind)) continue;
      const id = `${n.key}->${e.to}`;
      if (seen.has(id)) continue;
      seen.add(id);
      const edge = { id, sources: [n.key], targets: [e.to] };
      const ga = groupOf.get(n.key);
      if (ga && ga === groupOf.get(e.to)) groups.get(ga)!.edges!.push(edge);
      else rootEdges.push(edge);
    }

  const res = await elk.layout({
    id: "root",
    layoutOptions: {
      "elk.algorithm": "layered",
      "elk.direction": "DOWN",
      "elk.hierarchyHandling": "INCLUDE_CHILDREN",
      "elk.layered.spacing.nodeNodeBetweenLayers": "70",
      "elk.spacing.nodeNode": "36",
      "elk.spacing.componentComponent": "100",
      "elk.layered.nodePlacement.strategy": "BRANDES_KOEPF",
      "elk.layered.crossingMinimization.strategy": "LAYER_SWEEP",
      "elk.separateConnectedComponents": "true",
    },
    children: top,
    edges: rootEdges,
  });

  // ELK child coordinates are relative to their parent: make them absolute.
  const positions: Positions = {};
  const outGroups: Group[] = [];
  for (const c of res.children ?? []) {
    const x = c.x ?? 0;
    const y = c.y ?? 0;
    if (c.id.startsWith("g:")) {
      const ks: string[] = [];
      for (const k of c.children ?? []) {
        positions[k.id] = { x: x + (k.x ?? 0), y: y + (k.y ?? 0) };
        ks.push(k.id);
      }
      outGroups.push({ id: c.id, title: groupTitle(c.id.slice(2)), x, y, w: c.width ?? 0, h: c.height ?? 0, keys: ks });
    } else {
      positions[c.id] = { x, y };
    }
  }
  return { positions, groups: outGroups };
}
