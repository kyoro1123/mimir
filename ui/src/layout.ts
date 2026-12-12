// Global layered layout with ELK, computed once per graph in a web worker.
//
// Scene groups (runs of related labels in one source file, from Core) are
// laid out as compound nodes (ELK hierarchyHandling INCLUDE_CHILDREN), so a
// scene - minigame outcomes, a conversation's branches - stays together in a
// titled frame.
//
// Flow edges and shared-scene calls shape the layout; weak annotations (ref /
// learned) are drawn on top without moving anything, so positions stay
// stable as the player learns new edges.

import ELK, { type ElkExtendedEdge, type ElkNode } from "elkjs/lib/elk-api.js";
import elkWorkerUrl from "elkjs/lib/elk-worker.min.js?url";
import type { SceneGroup, StoryNode } from "./api";

export const NODE_W = 220;
export const NODE_H = 168;
const GROUP_PAD_TOP = 44;

export type Positions = Record<string, { x: number; y: number }>;
export type Group = { id: string; title: string; x: number; y: number; w: number; h: number; keys: string[] };
export type Layout = { positions: Positions; groups: Group[] };

const LAYOUT_KINDS = new Set(["seq", "jump", "choice", "condition", "call", "dynamic", "screen", "shared"]);

const elk = new ELK({ workerUrl: elkWorkerUrl });

export async function layoutGraph(nodes: StoryNode[], sceneGroups: SceneGroup[]): Promise<Layout> {
  const keys = new Set(nodes.map((n) => n.key));
  const titles = new Map(sceneGroups.map((g) => ["g:" + g.id, g.title]));
  const groupOf = new Map<string, string>();
  for (const n of nodes) if (n.group) groupOf.set(n.key, "g:" + n.group);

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
      outGroups.push({ id: c.id, title: titles.get(c.id) ?? "", x, y, w: c.width ?? 0, h: c.height ?? 0, keys: ks });
    } else {
      positions[c.id] = { x, y };
    }
  }
  return { positions, groups: outGroups };
}

/** Edges a player can travel: they define neighbourhoods and hop distances. */
export const FLOW_KINDS = new Set(["seq", "jump", "choice", "condition", "call", "dynamic", "screen", "learned"]);

/**
 * Local sheet: the focus node, what leads to it and where it leads, `depth`
 * hops each way. Each node sits on its hop distance (ancestors above, what
 * follows below; a node in both counts as following), and only edges going
 * down that order shape the layout, so arrows read top to bottom.
 */
export async function layoutLocal(
  nodes: Record<string, StoryNode>,
  focus: string,
  depth: number,
): Promise<{ positions: Positions; keys: string[] }> {
  const succ = new Map<string, string[]>();
  const pred = new Map<string, string[]>();
  const add = (m: Map<string, string[]>, a: string, b: string) => m.set(a, [...(m.get(a) ?? []), b]);
  for (const n of Object.values(nodes))
    for (const e of n.out)
      if (e.to && nodes[e.to] && e.to !== n.key && FLOW_KINDS.has(e.kind)) {
        add(succ, n.key, e.to);
        add(pred, e.to, n.key);
      }

  const layer = new Map([[focus, 0]]);
  const walk = (adj: Map<string, string[]>, sign: number) => {
    let frontier = [focus];
    for (let d = 1; d <= depth; d++) {
      const next: string[] = [];
      for (const k of frontier)
        for (const m of adj.get(k) ?? [])
          if (!layer.has(m)) {
            layer.set(m, sign * d);
            next.push(m);
          }
      frontier = next;
    }
  };
  walk(succ, 1);
  walk(pred, -1);

  const keys = [...layer.keys()];
  const edges = keys.flatMap((a) =>
    [...new Set(succ.get(a) ?? [])]
      .filter((b) => layer.has(b) && layer.get(b)! > layer.get(a)!)
      .map((b) => ({ id: `${a}->${b}`, sources: [a], targets: [b] })),
  );
  const res = await elk.layout({
    id: "local",
    layoutOptions: {
      "elk.algorithm": "layered",
      "elk.direction": "DOWN",
      "elk.layered.spacing.nodeNodeBetweenLayers": "70",
      "elk.spacing.nodeNode": "36",
      "elk.layered.nodePlacement.strategy": "BRANDES_KOEPF",
    },
    children: keys.map((k) => ({ id: k, width: NODE_W, height: NODE_H })),
    edges,
  });
  const positions: Positions = {};
  for (const c of res.children ?? []) positions[c.id] = { x: c.x ?? 0, y: c.y ?? 0 };
  return { positions, keys };
}
