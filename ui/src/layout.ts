// Global layout with ELK, computed once per graph (one game version) and order
// of the scenes (core/order.ts), in a web worker: the same game in the same
// order always gets the same picture.
//
// Each connected part of the story is laid out on its own with the layered
// algorithm, top to bottom; then the parts are packed into a rectangle in the
// chosen order, so labels the game reaches only through code (nothing links
// to them) fill a few rows instead of one endless strip.
//
// The order shapes the picture three ways: the sequence ELK gets its nodes in
// (it keeps it where that adds no crossings), the frames (scene groups, or
// name families), and, in story order, the main line kept straight.
//
// Frames are compound nodes (ELK hierarchyHandling INCLUDE_CHILDREN), so a
// scene stays together in a titled frame. Edges learned in play never shape the
// layout: they would move nodes from one session to the next.

import ELK, { type ElkExtendedEdge, type ElkNode } from "elkjs/lib/elk-api.js";
import elkWorkerUrl from "elkjs/lib/elk-worker.min.js?url";
import type { SceneGroup, StoryNode } from "./api";
import { FLOW_KINDS as STORY_FLOW } from "./core/graph";

export const NODE_W = 220;
export const NODE_H = 168;
const GROUP_PAD_TOP = 44;

export type Positions = Record<string, { x: number; y: number }>;
export type Group = { id: string; title: string; x: number; y: number; w: number; h: number; keys: string[] };
export type Layout = { positions: Positions; groups: Group[] };
/**
 * What an order of the scenes asks of a layout: the sequence of the scenes,
 * the frames, and the main line kept straight (story order). Both canvases use it.
 */
export type Arrangement = { sequence: string[]; frames: SceneGroup[]; straight: Set<string> | null };

/** Edges that shape the global layout: the story's flow and its annotations, not what was learned in play. */
const LAYOUT_KINDS = new Set([...STORY_FLOW, "shared", "ref"]);

const elk = new ELK({ workerUrl: elkWorkerUrl });

/** One connected part, laid out at the origin. */
type Part = { w: number; h: number; positions: Positions; groups: Group[] };

/**
 * `sequence`: every node key, in the chosen order. `frames`: the groups drawn as
 * titled frames. `straight`: the main line, kept in one column (story order).
 */
export async function layoutGraph(
  nodes: Record<string, StoryNode>,
  sequence: string[],
  frames: SceneGroup[],
  straight: Set<string> | null,
): Promise<Layout> {
  const titles = new Map(frames.map((g) => ["g:" + g.id, g.title]));
  const groupOf = new Map<string, string>();
  for (const g of frames) for (const k of g.keys) groupOf.set(k, "g:" + g.id);
  const links = (n: StoryNode) => n.out.filter((e) => e.to && nodes[e.to] && e.to !== n.key && LAYOUT_KINDS.has(e.kind));
  const sorted = sequence.map((k) => nodes[k]);

  // Connected parts, over layout edges and scene groups.
  const root = new Map<string, string>();
  const find = (k: string): string => {
    const r = root.get(k) ?? k;
    if (r === k) return k;
    const top = find(r);
    root.set(k, top);
    return top;
  };
  const join = (a: string, b: string) => root.set(find(a), find(b));
  for (const n of sorted) {
    const g = groupOf.get(n.key);
    if (g) join(n.key, g);
    for (const e of links(n)) join(n.key, e.to!);
  }
  const parts = new Map<string, StoryNode[]>();
  for (const n of sorted) {
    const r = find(n.key);
    if (!parts.has(r)) parts.set(r, []);
    parts.get(r)!.push(n);
  }

  const laid = await Promise.all(
    [...parts.values()].map((members): Promise<Part> | Part =>
      members.length === 1 && !groupOf.has(members[0].key)
        ? { w: NODE_W, h: NODE_H, positions: { [members[0].key]: { x: 0, y: 0 } }, groups: [] }
        : layoutPart(members, groupOf, titles, links, straight),
    ),
  );

  const packed = await elk.layout({
    id: "pack",
    layoutOptions: { "elk.algorithm": "rectpacking", "elk.aspectRatio": "1.6", "elk.spacing.nodeNode": "100" },
    children: laid.map((p, i) => ({ id: String(i), width: p.w, height: p.h })),
  });

  const positions: Positions = {};
  const groups: Group[] = [];
  packed.children!.forEach((box, i) => {
    const dx = box.x ?? 0;
    const dy = box.y ?? 0;
    for (const [k, p] of Object.entries(laid[i].positions)) positions[k] = { x: dx + p.x, y: dy + p.y };
    for (const g of laid[i].groups) groups.push({ ...g, x: dx + g.x, y: dy + g.y });
  });
  return { positions, groups };
}

async function layoutPart(
  members: StoryNode[],
  groupOf: Map<string, string>,
  titles: Map<string, string>,
  links: (n: StoryNode) => StoryNode["out"],
  straight: Set<string> | null,
): Promise<Part> {
  const inPart = new Set(members.map((n) => n.key));
  const leaf = (n: StoryNode): ElkNode => ({ id: n.key, width: NODE_W, height: NODE_H });
  const frames = new Map<string, ElkNode>();
  const top: ElkNode[] = [];
  for (const n of members) {
    const gid = groupOf.get(n.key);
    if (!gid) {
      top.push(leaf(n));
      continue;
    }
    let g = frames.get(gid);
    if (!g) {
      g = {
        id: gid,
        layoutOptions: { "elk.padding": `[top=${GROUP_PAD_TOP},left=16,bottom=16,right=16]` },
        children: [],
        edges: [],
      };
      frames.set(gid, g);
      top.push(g);
    }
    g.children!.push(leaf(n));
  }

  // An edge lives in the lowest container holding both ends.
  const rootEdges: ElkExtendedEdge[] = [];
  const seen = new Set<string>();
  for (const n of members)
    for (const e of links(n)) {
      if (!inPart.has(e.to!)) continue;
      const id = `${n.key}->${e.to}`;
      if (seen.has(id)) continue;
      seen.add(id);
      const edge: ElkExtendedEdge = { id, sources: [n.key], targets: [e.to!] };
      if (straight?.has(n.key) && straight.has(e.to!)) edge.layoutOptions = { "elk.layered.priority.straightness": "10" };
      const ga = groupOf.get(n.key);
      if (ga && ga === groupOf.get(e.to!)) frames.get(ga)!.edges!.push(edge);
      else rootEdges.push(edge);
    }

  const graph: ElkNode = {
    id: "part",
    layoutOptions: {
      "elk.algorithm": "layered",
      "elk.direction": "DOWN",
      "elk.hierarchyHandling": "INCLUDE_CHILDREN",
      "elk.padding": "[top=0,left=0,bottom=0,right=0]",
      "elk.layered.spacing.nodeNodeBetweenLayers": "70",
      "elk.spacing.nodeNode": "36",
      "elk.layered.nodePlacement.strategy": "BRANDES_KOEPF",
      "elk.layered.considerModelOrder.strategy": "NODES_AND_EDGES",
    },
    children: top,
    edges: rootEdges,
  };
  const res = await elk.layout(graph);

  // ELK child coordinates are relative to their parent: make them relative to the part.
  const positions: Positions = {};
  const groups: Group[] = [];
  for (const c of res.children ?? []) {
    const x = c.x ?? 0;
    const y = c.y ?? 0;
    if (c.id.startsWith("g:")) {
      const ks: string[] = [];
      for (const k of c.children ?? []) {
        positions[k.id] = { x: x + (k.x ?? 0), y: y + (k.y ?? 0) };
        ks.push(k.id);
      }
      groups.push({ id: c.id, title: titles.get(c.id) ?? "", x, y, w: c.width ?? 0, h: c.height ?? 0, keys: ks });
    } else {
      positions[c.id] = { x, y };
    }
  }
  return { w: res.width ?? 0, h: res.height ?? 0, positions, groups };
}

/** Edges a player can travel: they define neighbourhoods and hop distances. */
export const FLOW_KINDS = new Set([...STORY_FLOW, "learned"]);

/**
 * Local sheet: the focus node, what leads to it and where it leads, `depth`
 * hops each way. Each node sits on its hop distance (ancestors above, what
 * follows below; a node in both counts as following), and only edges going
 * down that order shape the layout, so arrows read top to bottom. Across a
 * layer, scenes follow the chosen order (in story order: a menu's choices left
 * to right), and in story order the main line runs straight, as on the map.
 */
export async function layoutLocal(
  nodes: Record<string, StoryNode>,
  focus: string,
  depth: number,
  { sequence, straight }: Pick<Arrangement, "sequence" | "straight">,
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

  // In the chosen order, which ELK keeps left to right where it adds no crossings.
  const at = new Map(sequence.map((k, i) => [k, i]));
  const keys = [...layer.keys()].sort((a, b) => at.get(a)! - at.get(b)!);
  const edges = keys.flatMap((a) =>
    [...new Set(succ.get(a) ?? [])]
      .filter((b) => layer.has(b) && layer.get(b)! > layer.get(a)!)
      .map((b): ElkExtendedEdge => ({
        id: `${a}->${b}`,
        sources: [a],
        targets: [b],
        ...(straight?.has(a) && straight.has(b) ? { layoutOptions: { "elk.layered.priority.straightness": "10" } } : {}),
      })),
  );
  const res = await elk.layout({
    id: "local",
    layoutOptions: {
      "elk.algorithm": "layered",
      "elk.direction": "DOWN",
      "elk.layered.spacing.nodeNodeBetweenLayers": "70",
      "elk.spacing.nodeNode": "36",
      "elk.layered.nodePlacement.strategy": "BRANDES_KOEPF",
      "elk.layered.considerModelOrder.strategy": "NODES_AND_EDGES",
    },
    children: keys.map((k) => ({ id: k, width: NODE_W, height: NODE_H })),
    edges,
  });
  const positions: Positions = {};
  for (const c of res.children ?? []) positions[c.id] = { x: c.x ?? 0, y: c.y ?? 0 };
  return { positions, keys };
}
