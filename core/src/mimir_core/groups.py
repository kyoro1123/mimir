"""Scene groups: cluster related labels so the flowchart keeps them together.

Authors name labels in their own way and Ren'Py prescribes no convention, so
grouping combines several signals, as in software architecture recovery
(Anquetil & Lethbridge: names reflect structure; hybrid lexical + structural
clustering beats either alone):

  * local labels   `parent.local` always join their parent (engine-enforced)
  * name           IDF-weighted token overlap plus shared leading tokens:
                   `v02_range_civ` ~ `v02_range_draw`; ubiquitous tokens such
                   as `v02` or `day` weigh little
  * flow           structural similarity (SCAN): shared neighbourhood
  * source file    a weak hint

The weight of names adapts to how informative this game's names are: when
almost no label has a lexical neighbour, flow decides. Groups come from
average-linkage agglomerative clustering with a similarity threshold and a
size cap; a group is titled by its members' common name prefix.
"""

from __future__ import annotations

import heapq
import math
import re
from collections import Counter, defaultdict
from itertools import combinations

from .graph import StoryGraph

THRESHOLD = 0.3  # minimum average similarity to merge two clusters
MAX_GROUP = 16  # labels per group: a scene, not a chapter
W_FILE = 0.1
LEXICAL_NEIGHBOUR = 0.5  # a label "has a name neighbour" above this similarity
FLOW_KINDS = {"seq", "jump", "choice", "condition", "call", "dynamic", "shared"}

RE_SPLIT = re.compile(r"[._\W]+|(?<=[a-z])(?=[A-Z])|(?<=[A-Za-z]{2})(?=\d)|(?<=\d)(?=[A-Za-z]{2})")


def tokens(label: str) -> list[str]:
    return [t.lower() for t in RE_SPLIT.split(label) if t]


class _Similarity:
    def __init__(self, g: StoryGraph):
        self.keys = list(g.nodes)
        self.tok = {k: tokens(k) for k in self.keys}
        df = Counter(t for k in self.keys for t in set(self.tok[k]))
        n = len(self.keys)
        self.idf = {t: math.log((n + 1) / c) for t, c in df.items()}
        self.file = {k: g.nodes[k].file for k in self.keys}
        self.nbr: dict[str, set[str]] = defaultdict(set)
        for k, node in g.nodes.items():
            for e in node.out:
                if e["to"] in g.nodes and e["to"] != k and e["kind"] in FLOW_KINDS:
                    self.nbr[k].add(e["to"])
                    self.nbr[e["to"]].add(k)

    def _weight(self, ts) -> float:
        return sum(self.idf[t] for t in ts)

    def lexical(self, a: str, b: str) -> float:
        ta, tb = self.tok[a], self.tok[b]
        union = self._weight(set(ta) | set(tb))
        if not union:
            return 0.0
        overlap = self._weight(set(ta) & set(tb)) / union
        prefix = 0
        while prefix < min(len(ta), len(tb)) and ta[prefix] == tb[prefix]:
            prefix += 1
        lead = self._weight(ta[:prefix]) / max(self._weight(ta), self._weight(tb))
        return (overlap + lead) / 2

    def flow(self, a: str, b: str) -> float:
        """Structural similarity (SCAN): cosine of closed neighbourhoods. Linked
        labels score high only with shared context; parallel outcomes that
        share a parent and a child score high without being linked."""
        na, nb = self.nbr[a] | {a}, self.nbr[b] | {b}
        return len(na & nb) / math.sqrt(len(na) * len(nb))

    @staticmethod
    def local_parent(a: str, b: str) -> bool:
        pa, pb = a.split(".", 1)[0], b.split(".", 1)[0]
        return pa == pb and ("." in a or "." in b)

    def matrix(self) -> dict[tuple[str, str], float]:
        lex = {(a, b): self.lexical(a, b) for a, b in combinations(self.keys, 2)}
        # How much do names say in this game? Share of labels with a lexical neighbour.
        best: dict[str, float] = defaultdict(float)
        for (a, b), s in lex.items():
            best[a] = max(best[a], s)
            best[b] = max(best[b], s)
        informative = sum(1 for k in self.keys if best[k] >= LEXICAL_NEIGHBOUR) / max(len(self.keys), 1)
        w_lex = 0.7 * informative
        w_flow = 1.0 - W_FILE - w_lex
        self.weights = {"name": round(w_lex, 2), "flow": round(w_flow, 2), "file": W_FILE}

        sim = {}
        for (a, b), s in lex.items():
            if self.local_parent(a, b):
                sim[(a, b)] = 1.0
                continue
            v = w_lex * s + w_flow * self.flow(a, b)
            if self.file[a] and self.file[a] == self.file[b]:
                v += W_FILE
            if v > 0:
                sim[(a, b)] = v
        return sim


def _agglomerate(keys: list[str], sim: dict[tuple[str, str], float]) -> list[list[str]]:
    """Average linkage over a sparse similarity matrix, best pair first."""
    members = {k: [k] for k in keys}
    total: dict[str, dict[str, float]] = defaultdict(dict)  # summed pairwise similarity
    for (a, b), s in sim.items():
        total[a][b] = total[b][a] = s

    def avg(x: str, y: str) -> float:
        return total[x].get(y, 0.0) / (len(members[x]) * len(members[y]))

    heap = [(-avg(a, b), a, b) for a, b in sim if avg(a, b) >= THRESHOLD]
    heapq.heapify(heap)
    while heap:
        neg, x, y = heapq.heappop(heap)
        if x not in members or y not in members or -neg != avg(x, y):
            continue  # stale entry
        if len(members[x]) + len(members[y]) > MAX_GROUP:
            continue
        members[x] += members.pop(y)
        for z, s in total.pop(y).items():
            del total[z][y]
            if z != x:
                total[x][z] = total[z][x] = total[x].get(z, 0.0) + s
        total[x].pop(x, None)
        for z in total[x]:
            if avg(x, z) >= THRESHOLD:
                heapq.heappush(heap, (-avg(x, z), x, z))
    return list(members.values())


def _title(g: StoryGraph, keys: list[str]) -> str:
    """Common name prefix of the members ("v02 range"), else the main label."""
    prefix = []
    for column in zip(*(tokens(k) for k in keys)):
        if len(set(column)) != 1:
            break
        prefix.append(column[0])
    if len(prefix) >= 2:
        return " ".join(prefix)
    return g.nodes[max(keys, key=lambda k: g.nodes[k].lines)].title


def assign_groups(g: StoryGraph) -> dict[str, object]:
    sim_ = _Similarity(g)
    sim = sim_.matrix()
    clusters = _agglomerate(sim_.keys, sim)
    order = {k: i for i, k in enumerate(g.nodes)}
    groups = []
    for keys in sorted((c for c in clusters if len(c) > 1), key=lambda c: min(order[k] for k in c)):
        keys.sort(key=order.__getitem__)
        gid = f"g{len(groups)}"
        for k in keys:
            g.nodes[k].group = gid
        groups.append({"id": gid, "title": _title(g, keys), "keys": keys})
    g.groups = groups
    stats = {"groups": len(groups), "grouped": sum(len(x["keys"]) for x in groups), "weights": sim_.weights}
    g.stats["grouping"] = stats
    return stats

