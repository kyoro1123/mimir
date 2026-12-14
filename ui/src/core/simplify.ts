// Node-level simplification passes on a StoryGraph.
//
// Only flow edges (FLOW_KINDS) shape the structure; annotation edges (`shared`,
// `ref`) are carried along.
//
//   1. eliminate routers - labels with no dialogue and no visuals that only
//                          dispatch (if-chains, `_end` labels); edges pass
//                          through them and pick up their conditions.
//   2. prune empty roots - entry labels with nothing to show.

import type { OutEdge } from "../api";
import { push } from "./export";
import { FLOW_KINDS, type Node, type StoryGraph } from "./graph";

const ROUTER_MAX_FANOUT = 16;

const flow = (n: Node) => n.out.filter((e) => e.to && FLOW_KINDS.has(e.kind));

function predecessors(nodes: Map<string, Node>): Map<string, string[]> {
  const p = new Map<string, string[]>();
  for (const [k, n] of nodes) for (const e of flow(n)) push(p, e.to!, k);
  return p;
}

const joinText = (a: string | null, b: string | null) => (a && b ? `${a} → ${b}` : a || b);

function eliminateRouters(g: StoryGraph): void {
  const nodes = g.nodes;
  let changed = true;
  while (changed) {
    changed = false;
    let preds = predecessors(nodes);
    for (const k of [...nodes.keys()]) {
      const n = nodes.get(k);
      if (!n || n.root || n.lines || n.media.length || !flow(n).length) continue;
      const ps = (preds.get(k) ?? []).filter((p) => p !== k);
      const outs = flow(n).filter((e) => e.to !== k);
      if (!ps.length || !outs.length || ps.length * outs.length > ROUTER_MAX_FANOUT) continue;
      for (const p of ps) {
        const pn = nodes.get(p)!;
        const out: OutEdge[] = [];
        for (const e of pn.out) {
          if (e.to !== k) {
            out.push(e);
            continue;
          }
          for (const o of outs) {
            if (out.some((x) => x.to === o.to)) continue;
            out.push({
              to: o.to, kind: e.kind === "seq" || e.kind === "jump" ? o.kind : e.kind,
              text: joinText(e.text, o.text), cond: o.cond || e.cond,
              steps: [...(e.steps ?? []), ...(o.steps ?? [])],
            });
          }
        }
        pn.out = out;
      }
      // Annotation edges of the router move to its (first) predecessor.
      const first = nodes.get(ps[0])!;
      first.out.push(...n.out.filter((e) => !FLOW_KINDS.has(e.kind) && e.to !== first.key));
      // Statements of a removed router belong to its only predecessor; with
      // several, they are left unmapped (the live view keeps the last node).
      for (const [sid, owner] of g.stmtToNode) {
        if (owner !== k) continue;
        if (ps.length === 1) g.stmtToNode.set(sid, ps[0]);
        else g.stmtToNode.delete(sid);
      }
      nodes.delete(k);
      changed = true;
      preds = predecessors(nodes);
    }
  }
}

/** Entry points with no dialogue and no pictures (chapter-end markers,
 * minigame dice rolls, gallery helpers) carry nothing for a walkthrough: drop
 * dead-end ones, and let one-exit ones hand their entry role on. */
function pruneEmptyRoots(g: StoryGraph): void {
  const nodes = g.nodes;
  let changed = true;
  while (changed) {
    changed = false;
    const preds = predecessors(nodes);
    for (const [k, n] of nodes) {
      if (!n.root || n.lines || n.media.length || preds.get(k)?.length) continue;
      const out = flow(n).filter((e) => e.to !== k && nodes.has(e.to!));
      if (out.length > 1) continue;
      if (out.length) {
        const t = nodes.get(out[0].to!)!;
        t.root ||= n.root;
      }
      for (const [sid, owner] of g.stmtToNode) if (owner === k) g.stmtToNode.delete(sid);
      nodes.delete(k);
      for (const m of nodes.values()) m.out = m.out.filter((e) => e.to !== k);
      changed = true;
      break;
    }
  }
}

export function simplify(g: StoryGraph): void {
  eliminateRouters(g);
  pruneEmptyRoots(g);
  for (const [sid, k] of g.stmtToNode) if (!g.nodes.has(k)) g.stmtToNode.delete(sid);
}
