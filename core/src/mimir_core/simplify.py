"""Node-level simplification passes on a StoryGraph.

Only *flow* edges (jump / seq / choice / condition / call / dynamic) shape the
structure; `ref` and `shared` edges are carried along as annotations.

  1. eliminate routers  - nodes with no dialogue and no visuals that only
                          dispatch (if-chains); their conditions move onto edges.
  2. collapse loops     - a strongly connected component (ask-loops, scene
                          loops, small hubs) becomes one node, up to a size cap.
  3. merge chains       - A -> B where A has one flow successor and B one flow
                          predecessor are merged (repeat of the §3 rule).
"""

from __future__ import annotations

from collections import defaultdict
from typing import Any

from .graph import NODE_SOFT_LINES, Node, StoryGraph

ANNOTATION_KINDS = {"ref", "shared"}
LOOP_MAX_LINES = 200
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


def _absorb(into: Node, other: Node) -> None:
    into.labels += [l for l in other.labels if l not in into.labels]
    into.beats += other.beats
    into.stmts += other.stmts
    files = {m["file"] for m in into.media}
    into.media += [m for m in other.media if m["file"] not in files]
    into.lines += other.lines
    if (into.cover is None or into.cover.get("inherited")) and other.media:
        into.cover = other.media[0]
    into.root = into.root or other.root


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


def _sccs(nodes: dict[str, Node]) -> list[list[str]]:
    """Tarjan's algorithm, iterative."""
    index: dict[str, int] = {}
    low: dict[str, int] = {}
    on: set[str] = set()
    stack: list[str] = []
    out: list[list[str]] = []
    counter = 0
    for root in nodes:
        if root in index:
            continue
        work = [(root, iter([e["to"] for e in _flow(nodes[root]) if e["to"] in nodes]))]
        index[root] = low[root] = counter
        counter += 1
        stack.append(root)
        on.add(root)
        while work:
            v, it = work[-1]
            advanced = False
            for w in it:
                if w not in index:
                    index[w] = low[w] = counter
                    counter += 1
                    stack.append(w)
                    on.add(w)
                    work.append((w, iter([e["to"] for e in _flow(nodes[w]) if e["to"] in nodes])))
                    advanced = True
                    break
                if w in on:
                    low[v] = min(low[v], index[w])
            if advanced:
                continue
            work.pop()
            if work:
                low[work[-1][0]] = min(low[work[-1][0]], low[v])
            if low[v] == index[v]:
                comp = []
                while True:
                    w = stack.pop()
                    on.discard(w)
                    comp.append(w)
                    if w == v:
                        break
                out.append(comp)
    return out


def collapse_loops(g: StoryGraph) -> int:
    nodes = g.nodes
    collapsed = 0
    preds = _preds(nodes)
    for comp in _sccs(nodes):
        if len(comp) < 2:
            n = nodes[comp[0]]
            if any(e["to"] == n.key for e in _flow(n)):
                n.out = [e for e in n.out if e["to"] != n.key]
                n.loop = True
            continue
        members = set(comp)
        if sum(nodes[k].lines for k in comp) > LOOP_MAX_LINES:
            continue
        # Entry: the member entered from outside (or a root), else any.
        entries = [k for k in comp if nodes[k].root or any(p not in members for p in preds.get(k, []))]
        entry = sorted(entries or comp, key=lambda k: (not nodes[k].root, k))[0]
        head = nodes[entry]
        # Absorb the rest in a stable order: BFS from the entry inside the SCC.
        order, seen = [], {entry}
        queue = [entry]
        while queue:
            k = queue.pop(0)
            for e in _flow(nodes[k]):
                t = e["to"]
                if t in members and t not in seen:
                    seen.add(t)
                    order.append(t)
                    queue.append(t)
        external: list[dict[str, Any]] = []
        for k in [entry] + order:
            for e in nodes[k].out:
                if e["to"] in members:
                    continue
                if not any(x["to"] == e["to"] for x in external):
                    external.append(e)
        for k in order:
            _absorb(head, nodes[k])
            for sid in nodes[k].stmts:
                g.stmt_to_node[sid] = entry
        for sid, owner in list(g.stmt_to_node.items()):
            if owner in members:
                g.stmt_to_node[sid] = entry
        head.out = external
        head.loop = True  # type: ignore[attr-defined]
        for k in order:
            del nodes[k]
            _retarget(nodes, k, entry)
        collapsed += 1
        preds = _preds(nodes)
    return collapsed


def merge_chains(g: StoryGraph) -> int:
    nodes = g.nodes
    merged = 0
    changed = True
    while changed:
        changed = False
        preds = _preds(nodes)
        for k in list(nodes):
            a = nodes.get(k)
            if a is None:
                continue
            flow = _flow(a)
            if len(flow) != 1:
                continue
            b_key = flow[0]["to"]
            if b_key == k or b_key not in nodes:
                continue
            b = nodes[b_key]
            if b.root or len(preds.get(b_key, [])) != 1:
                continue
            # Keep the scene-sized split made at label boundaries.
            if b.labels and b.key in b.labels and a.lines >= NODE_SOFT_LINES and b.lines:
                continue
            _absorb(a, b)
            a.out = [e for e in a.out if e["to"] != b_key] + b.out
            for sid, owner in list(g.stmt_to_node.items()):
                if owner == b_key:
                    g.stmt_to_node[sid] = k
            if getattr(b, "loop", False):
                a.loop = True  # type: ignore[attr-defined]
            del nodes[b_key]
            _retarget(nodes, b_key, k)
            merged += 1
            changed = True
            preds = _preds(nodes)
    return merged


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
    c = collapse_loops(g)
    m = merge_chains(g)
    r2 = eliminate_routers(g)
    m2 = merge_chains(g)
    p = prune_empty_roots(g)
    g.roots = [k for k in g.roots if k in g.nodes]
    for sid in [s for s, k in g.stmt_to_node.items() if k not in g.nodes]:
        del g.stmt_to_node[sid]
    stats = {
        "nodes_before": before, "routers_removed": r + r2, "loops_collapsed": c,
        "chains_merged": m + m2, "empty_roots_pruned": p, "nodes_after": len(g.nodes),
        "edges_after": sum(len(n.out) for n in g.nodes.values()),
    }
    g.stats.update({"simplify": stats, "nodes": len(g.nodes), "edges": stats["edges_after"]})
    return stats
