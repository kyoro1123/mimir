"""Scene groups: keep the labels of one scene together on the flowchart.

Label names follow no convention, but the script itself has an order: authors
write a scene top to bottom in one file, and Ren'Py records where every label
is. A scene is therefore a contiguous run of labels in a source file that are
related in the flow:

  1. sort each file's labels by line;
  2. cut between two neighbours that share no flow (structural similarity
     below MIN_LINK);
  3. split runs longer than MAX_GROUP at their weakest link.

Structural similarity (SCAN) is the cosine of closed flow neighbourhoods: high
for linked labels with shared context and for parallel outcomes of one choice
(same parent, same follow-up), low for labels that only meet at a busy hub.
"""

from __future__ import annotations

import math
from collections import defaultdict

from .graph import FLOW_KINDS, StoryGraph

MIN_LINK = 0.15  # neighbours less similar than this start a new scene
MAX_GROUP = 16  # labels per group: a scene, not a chapter


def _neighbours(g: StoryGraph) -> dict[str, set[str]]:
    nbr: dict[str, set[str]] = defaultdict(set)
    for k, node in g.nodes.items():
        for e in node.out:
            if e["to"] in g.nodes and e["to"] != k and (e["kind"] in FLOW_KINDS or e["kind"] == "shared"):
                nbr[k].add(e["to"])
                nbr[e["to"]].add(k)
    return nbr


def _split(run: list[str], links: list[float]) -> list[list[str]]:
    """Cut a run (links[i] joins run[i] and run[i+1]) at its weakest links
    until every piece fits in MAX_GROUP."""
    if len(run) <= MAX_GROUP:
        return [run]
    # Weakest link; among equals the one nearest the middle, for balanced pieces.
    cut = min(range(len(links)), key=lambda i: (links[i], abs(2 * i + 2 - len(run))))
    return _split(run[: cut + 1], links[:cut]) + _split(run[cut + 1 :], links[cut + 1 :])


def scenes(g: StoryGraph) -> list[list[str]]:
    nbr = _neighbours(g)

    def link(a: str, b: str) -> float:
        na, nb = nbr[a] | {a}, nbr[b] | {b}
        return len(na & nb) / math.sqrt(len(na) * len(nb))

    by_file: dict[str, list[str]] = defaultdict(list)
    for k, n in g.nodes.items():
        if n.file is not None and n.line is not None:
            by_file[n.file].append(k)

    out: list[list[str]] = []
    for keys in by_file.values():
        keys.sort(key=lambda k: g.nodes[k].line)
        run, links = [keys[0]], []
        for a, b in zip(keys, keys[1:], strict=False):
            s = link(a, b)
            if s < MIN_LINK:
                out += _split(run, links)
                run, links = [], []
            else:
                links.append(s)
            run.append(b)
        out += _split(run, links)
    return [r for r in out if len(r) > 1]


def assign_groups(g: StoryGraph) -> dict[str, int]:
    """Set node.group and g.groups; a group is titled by its first label."""
    order = {k: i for i, k in enumerate(g.nodes)}  # reading order
    groups = []
    for keys in sorted(scenes(g), key=lambda r: min(order[k] for k in r)):
        gid = f"g{len(groups)}"
        for k in keys:
            g.nodes[k].group = gid
        groups.append({"id": gid, "title": g.nodes[keys[0]].title, "keys": keys})
    g.groups = groups
    stats = {"groups": len(groups), "grouped": sum(len(x["keys"]) for x in groups)}
    g.stats["grouping"] = stats
    return stats
