"""Node-level simplification passes on a StoryGraph.

Only *flow* edges (jump / seq / choice / condition / call / dynamic) shape the
structure; `ref` and `shared` edges are carried along as annotations.

  1. eliminate routers  - labels with no dialogue and no visuals that only
                          dispatch (if-chains, `_end` labels); edges pass through
                          them and pick up their conditions.
  2. prune empty roots  - entry labels with nothing to show.
"""

from __future__ import annotations

from collections import defaultdict
from typing import Any

from .graph import Node, StoryGraph

ANNOTATION_KINDS = {"ref", "shared"}
ROUTER_MAX_FANOUT = 16


def _flow(n: Node) -> list[dict[str, Any]]:
    return [e for e in n.out if e["to"] and e["kind"] not in ANNOTATION_KINDS]


def _preds(nodes: dict[str, Node]) -> dict[str, list[str]]:
    p: dict[str, list[str]] = defaultdict(list)
    for k, n in nodes.items():
        for e in _flow(n):
            p[e["to"]].append(k)
    return p


def _join_text(a: str | None, b: str | None) -> str | None:
    if a and b:
        return f"{a} → {b}"
    return a or b


def _retarget(nodes: dict[str, Node], old: str, new: str) -> None:
    for n in nodes.values():
        seen: set[str | None] = set()
        out = []
        for e in n.out:
            if e["to"] == old:
                e = dict(e, to=new)
            if e["to"] == n.key and e["kind"] in ANNOTATION_KINDS:
                continue
            ident = (e["to"], e["kind"] in ANNOTATION_KINDS)
            if ident in seen and e["to"] is not None:
                continue
            seen.add(ident)
            out.append(e)
        n.out = out




def eliminate_routers(g: StoryGraph) -> int:
    nodes = g.nodes
    removed = 0
    changed = True
    while changed:
        changed = False
        preds = _preds(nodes)
        for k in list(nodes):
            n = nodes.get(k)
            if n is None or n.root or n.lines or n.media or not _flow(n):
                continue
            ps = [p for p in preds.get(k, []) if p != k]
            outs = [e for e in _flow(n) if e["to"] != k]
            if not ps or not outs or len(ps) * len(outs) > ROUTER_MAX_FANOUT:
                continue
            for p in ps:
                pn = nodes[p]
                new_out = []
                for e in pn.out:
                    if e["to"] != k:
                        new_out.append(e)
                        continue
                    for o in outs:
                        if any(x["to"] == o["to"] for x in new_out):
                            continue
                        new_out.append({
                            "to": o["to"], "kind": o["kind"] if e["kind"] in ("seq", "jump") else e["kind"],
                            "text": _join_text(e.get("text"), o.get("text")),
                            "cond": o.get("cond") or e.get("cond"),
                        })
                pn.out = new_out
            # Annotation edges of the router move to its (first) predecessor.
            pn = nodes[ps[0]]
            pn.out += [e for e in n.out if e["kind"] in ANNOTATION_KINDS and e["to"] != pn.key]
            # Statements of a removed router belong to its only predecessor; with
            # several, they are left unmapped (the live view keeps the last node).
            for sid, owner in list(g.stmt_to_node.items()):
                if owner == k:
                    if len(ps) == 1:
                        g.stmt_to_node[sid] = ps[0]
                    else:
                        del g.stmt_to_node[sid]
            del nodes[k]
            removed += 1
            changed = True
            preds = _preds(nodes)
    return removed








def prune_empty_roots(g: StoryGraph) -> int:
    """Entry points with no dialogue and no pictures (chapter-end markers,
    minigame dice rolls, gallery helpers) carry nothing for a walkthrough:
    drop dead-end ones, and let one-exit ones hand their entry role on."""
    nodes = g.nodes
    removed = 0
    changed = True
    while changed:
        changed = False
        preds = _preds(nodes)
        for k in list(nodes):
            n = nodes[k]
            if not n.root or n.lines or n.media or preds.get(k):
                continue
            flow = [e for e in _flow(n) if e["to"] != k and e["to"] in nodes]
            if len(flow) > 1:
                continue
            if flow:
                t = nodes[flow[0]["to"]]
                if not t.root:
                    t.root = n.root
                    g.roots.append(t.key)
            for sid, owner in list(g.stmt_to_node.items()):
                if owner == k:
                    del g.stmt_to_node[sid]
            del nodes[k]
            for m in nodes.values():
                m.out = [e for e in m.out if e["to"] != k]
            removed += 1
            changed = True
            break
    return removed


def simplify(g: StoryGraph) -> dict[str, int]:
    before = len(g.nodes)
    r = eliminate_routers(g)
    p = prune_empty_roots(g)
    g.roots = [k for k in g.roots if k in g.nodes]
    for sid in [s for s, k in g.stmt_to_node.items() if k not in g.nodes]:
        del g.stmt_to_node[sid]
    stats = {
        "nodes_before": before, "routers_removed": r, "empty_roots_pruned": p,
        "nodes_after": len(g.nodes),
        "edges_after": sum(len(n.out) for n in g.nodes.values()),
    }
    g.stats.update({"simplify": stats, "nodes": len(g.nodes), "edges": stats["edges_after"]})
    return stats
