"""Branch-aware story graph (design doc §3).

Pipeline:
  1. Statement CFG from the raw export (calls resolved: single-site callees are
     inlined, multi-site callees become "shared" subgraphs).
  2. Classify every decision (Menu / If / While / python jump). A decision is
     *structural* when its branches lead to different labels; otherwise it is
     *flavor* and is folded, with everything inside it, into one super-statement.
  3. On the folded graph, a statement starts a node iff its in-degree != 1 or its
     single predecessor has out-degree != 1. Nodes are maximal chains.
"""

from __future__ import annotations

import re
from collections import defaultdict, deque
from dataclasses import dataclass, field
from typing import Any

from .export import Export

# Statement types whose branches make a decision.
DECISION_TYPES = {"Menu", "If", "While"}
SAY_TYPES = {"Say", "TranslateSay"}
# Convergence search depth (statements) and the size up to which branches that
# cross labels before rejoining are still folded into one node.
JOIN_HORIZON = 400
LABEL_FOLD_MAX_LINES = 80
JOIN_CANDIDATES = 4
# A linear run of labels becomes a new node at the next label once it has this many lines.
NODE_SOFT_LINES = 100

# Labels that are never part of the story graph.
TECHNICAL_LABELS = {
    "splashscreen", "before_main_menu", "main_menu", "after_load", "after_warp",
    "quit", "after_quit",
}

RE_PY_JUMP = re.compile(r"""renpy\.jump\(\s*['"]([^'"]+)['"]""")
RE_STR = re.compile(r"""['"]([A-Za-z_][\w.]*)['"]""")
RE_ASSIGN = re.compile(r"""^\s*(?:\$\s*)?([A-Za-z_][\w.]*)\s*(\+=|-=|=)\s*(.+?)\s*$""")
RE_GALLERY = re.compile(r"^gallery__(?:\d+_)?[^_].*?__(?:\d+_)?(.+)$")


def pretty_title(label: str) -> str:
    m = RE_GALLERY.match(label)
    if m:
        label = m.group(1)
    return label.replace("_", " ").strip()


@dataclass(slots=True)
class Edge:
    to: str
    kind: str  # seq | jump | choice | condition | call | dynamic
    text: str | None = None
    cond: str | None = None


@dataclass
class Node:
    key: str
    title: str
    labels: list[str]
    stmts: list[str]  # chain statements in order (folded decisions appear as one id)
    beats: list[dict[str, Any]] = field(default_factory=list)
    media: list[dict[str, Any]] = field(default_factory=list)
    cover: dict[str, Any] | None = None
    out: list[dict[str, Any]] = field(default_factory=list)
    root: str | None = None  # "start" | "orphan" | "shared" | None
    lines: int = 0
    loop: bool = False  # a collapsed loop (ask-loop, scene loop, small hub)
    choices: int = 0  # in-node (flavor) menus
    key_choices: int = 0  # ... whose effects are tested by a condition elsewhere

    def to_json(self) -> dict[str, Any]:
        return {
            "key": self.key, "title": self.title, "labels": self.labels, "root": self.root,
            "lines": self.lines, "loop": self.loop, "choices": self.choices,
            "key_choices": self.key_choices, "cover": self.cover, "media": self.media,
            "out": self.out,
        }


@dataclass
class StoryGraph:
    nodes: dict[str, Node]
    stmt_to_node: dict[str, str]
    roots: list[str]
    stats: dict[str, Any]

    def to_json(self) -> dict[str, Any]:
        return {
            "nodes": [n.to_json() for n in self.nodes.values()],
            "roots": self.roots,
            "stats": self.stats,
        }


def is_technical_label(name: str) -> bool:
    low = name.lower()
    return (
        name.startswith("_")
        or name in TECHNICAL_LABELS
        or low.startswith("gallery")
        or "test" in low.split("_")
        or low.endswith("_test")
    )


class _Builder:
    def __init__(self, ex: Export):
        self.ex = ex
        self.stmts: dict[str, dict[str, Any]] = ex["stmts"]
        self.labels: dict[str, str] = ex["labels"]
        self.images: dict[str, Any] = ex.get("images", {})
        self.dynamic_exits: set[str] = set()
        self.shared_refs: dict[str, list[str]] = defaultdict(list)  # call stmt -> callee label stmts
        self.string_refs: dict[str, list[str]] = defaultdict(list)  # python stmt -> label stmts named in it

    # ------------------------------------------------------------------ 1. CFG

    def _label_stmt(self, name: str | None) -> str | None:
        if name is None:
            return None
        sid = self.labels.get(name)
        return sid if sid in self.stmts else None

    def _dynamic_candidates(self, var: str) -> list[str]:
        """Targets of `jump expression VAR`: string literals assigned to VAR."""
        pat = re.compile(r"\b" + re.escape(var.strip()) + r"""\s*=\s*['"]([^'"]+)['"]""")
        found: list[str] = []
        for s in self.stmts.values():
            if s["t"] == "Python":
                for m in pat.finditer(s.get("code") or ""):
                    if m.group(1) in self.labels and m.group(1) not in found:
                        found.append(m.group(1))
        return found

    def build_cfg(self) -> None:
        stmts = self.stmts
        exists = stmts.__contains__

        # Call sites per callee, and incoming jumps per label.
        call_sites: dict[str, list[str]] = defaultdict(list)
        jumped_to: set[str] = set()
        for sid, s in stmts.items():
            if s["t"] == "Call" and not s.get("expr"):
                callee = self._label_stmt(s["target"])
                if callee:
                    call_sites[callee].append(sid)
            elif s["t"] == "Jump" and not s.get("expr"):
                callee = self._label_stmt(s["target"])
                if callee:
                    jumped_to.add(callee)
        # Fallthrough into a label also counts as a non-call entry.
        for sid, s in stmts.items():
            n = s.get("n")
            if n and stmts.get(n, {}).get("t") == "Label" and s["t"] not in ("Jump", "Return"):
                jumped_to.add(n)

        self.inline_callee = {
            callee: sites[0]
            for callee, sites in call_sites.items()
            if len(sites) == 1 and callee not in jumped_to
        }
        # Multi-site callees without any dialogue are utilities (UI, thumbnails,
        # bookkeeping): calls to them are plain statements, not graph edges.
        self.utility_callees = {
            callee for callee, sites in call_sites.items()
            if callee not in self.inline_callee and not self._has_dialogue(callee)
        }

        succ: dict[str, list[Edge]] = {}
        for sid, s in stmts.items():
            t = s["t"]
            n = s.get("n") if exists(s.get("n") or "") else None
            edges: list[Edge] = []

            if t == "Jump":
                if s.get("expr"):
                    cands = self._dynamic_candidates(s["target"])
                    for c in cands:
                        edges.append(Edge(self.labels[c], "dynamic", cond=s["target"]))
                    if not cands:
                        self.dynamic_exits.add(sid)
                else:
                    tgt = self._label_stmt(s["target"])
                    if tgt:
                        edges.append(Edge(tgt, "jump"))
            elif t == "Call":
                callee = None if s.get("expr") else self._label_stmt(s["target"])
                if callee and self.inline_callee.get(callee) == sid:
                    edges.append(Edge(callee, "call"))
                else:
                    if callee and callee not in self.utility_callees:
                        self.shared_refs[sid].append(callee)
                    if n:
                        edges.append(Edge(n, "seq"))
            elif t == "Return":
                pass  # filled in below for inlined callees
            elif t == "Menu":
                for item in s.get("items", []):
                    if item.get("b") and exists(item["b"]):
                        edges.append(Edge(item["b"], "choice", text=item.get("text"), cond=item.get("cond")))
            elif t == "If":
                has_else = False
                for e in s.get("entries", []):
                    cond = e.get("cond")
                    if cond == "True":
                        has_else = True
                    if e.get("b") and exists(e["b"]):
                        edges.append(Edge(e["b"], "condition", text="else" if cond == "True" else cond, cond=cond))
                if not has_else and n:
                    edges.append(Edge(n, "condition", text="else", cond=None))
            elif t == "While":
                if s.get("b") and exists(s["b"]):
                    edges.append(Edge(s["b"], "condition", text=s.get("cond"), cond=s.get("cond")))
                if n:
                    edges.append(Edge(n, "condition", text="not (%s)" % s.get("cond"), cond=None))
            else:
                if t == "Python":
                    code = s.get("code") or ""
                    jumped = set()
                    for m in RE_PY_JUMP.finditer(code):
                        tgt = self._label_stmt(m.group(1))
                        if tgt:
                            edges.append(Edge(tgt, "jump"))
                            jumped.add(tgt)
                    # Other label names in string literals (timer_jump = "x",
                    # scheduler("x"), ...): weak, dashed references.
                    for m in RE_STR.finditer(code):
                        tgt = self._label_stmt(m.group(1))
                        if tgt and tgt not in jumped and tgt not in self.string_refs[sid]:
                            self.string_refs[sid].append(tgt)
                if n:
                    edges.append(Edge(n, "seq"))
            succ[sid] = edges

        # Returns of inlined callees go back to their single call site.
        for callee, site in self.inline_callee.items():
            ret_to = stmts[site].get("n")
            if not ret_to or not exists(ret_to):
                continue
            for r in self._reachable_returns(callee, succ):
                if not any(e.to == ret_to for e in succ[r]):
                    succ[r].append(Edge(ret_to, "seq"))
        self.succ = succ

    def _has_dialogue(self, label_sid: str, limit: int = 5000) -> bool:
        """Does the subroutine starting at this label say anything (raw flow)?"""
        seen = {label_sid}
        q = deque([label_sid])
        while q and len(seen) < limit:
            s = q.popleft()
            st = self.stmts[s]
            if st["t"] in SAY_TYPES or st["t"] == "Menu":
                return True
            nxt = []
            if st["t"] == "Jump" and not st.get("expr"):
                nxt.append(self._label_stmt(st["target"]))
            elif st["t"] == "Menu":
                nxt += [i.get("b") for i in st.get("items", [])]
            elif st["t"] == "If":
                nxt += [e.get("b") for e in st.get("entries", [])] + [st.get("n")]
            elif st["t"] == "While":
                nxt += [st.get("b"), st.get("n")]
            elif st["t"] != "Return":
                nxt.append(st.get("n"))
            for x in nxt:
                if x and x in self.stmts and x not in seen:
                    seen.add(x)
                    q.append(x)
        return False

    def _reachable_returns(self, start: str, succ: dict[str, list[Edge]]) -> list[str]:
        seen = {start}
        q = deque([start])
        rv = []
        while q:
            s = q.popleft()
            if self.stmts[s]["t"] == "Return":
                rv.append(s)
                continue
            for e in succ.get(s, []):
                if e.kind == "call":
                    continue  # nested subroutine returns belong to it
                if e.to not in seen:
                    seen.add(e.to)
                    q.append(e.to)
            # Continue past a nested inline call at its return site.
            st = self.stmts[s]
            if st["t"] == "Call" and any(e.kind == "call" for e in succ.get(s, [])):
                n = st.get("n")
                if n and n in self.stmts and n not in seen:
                    seen.add(n)
                    q.append(n)
        return rv

    # ------------------------------------------------------- reachability

    def compute_roots(self) -> None:
        start = self._label_stmt("start")
        self.root_kind: dict[str, str] = {}
        if start:
            self.root_kind[start] = "start"
        for callees in self.shared_refs.values():
            for c in callees:
                self.root_kind.setdefault(c, "shared")

        reach = self._reach(list(self.root_kind))
        # Story labels nothing reaches statically (dynamic targets we could not
        # resolve, scenes entered from screens, ...) become extra roots.
        for name, sid in sorted(self.labels.items()):
            if sid not in reach and sid in self.stmts and not is_technical_label(name):
                self.root_kind.setdefault(sid, "orphan")
                reach |= self._reach([sid])
        self.reachable = reach

    def _reach(self, starts: list[str]) -> set[str]:
        seen = set(starts)
        q = deque(starts)
        while q:
            s = q.popleft()
            for e in self.succ.get(s, []):
                if e.to not in seen:
                    seen.add(e.to)
                    q.append(e.to)
            for c in self.shared_refs.get(s, []) + self.string_refs.get(s, []):
                if c not in seen:
                    seen.add(c)
                    q.append(c)
        return seen

    # --------------------------------------------------- 2. decisions

    def _bounded_dist(self, start: str, origin: str) -> dict[str, int]:
        """BFS distances from `start` (up to JOIN_HORIZON steps), not re-entering
        the decision itself. Labels are crossed: whether a join behind a label
        still counts as "the same scene" is decided by the region size."""
        dist = {start: 0}
        q = deque([start])
        while q:
            s = q.popleft()
            if s == origin or dist[s] >= JOIN_HORIZON:
                continue
            for e in self.succ.get(s, []):
                if e.to not in dist:
                    dist[e.to] = dist[s] + 1
                    q.append(e.to)
        return dist

    def _lead_in(self, origin: str) -> set[str]:
        """The decision plus the straight run leading into it (its label, a
        scene, ...): loops that come back there have returned to the decision."""
        out = {origin}
        cur = origin
        while True:
            ps = self.pred.get(cur, [])
            if len(ps) != 1 or len(self.succ.get(ps[0], [])) != 1 or ps[0] in out:
                return out
            cur = ps[0]
            out.add(cur)

    def _region(self, start: str, join: str, stop: set[str]) -> set[str] | None:
        """Statements of a branch strictly before the join point, or None when
        some path never gets there: it ends (return / end of game) or runs
        past JOIN_HORIZON statements. Paths back to the decision are fine."""
        region: set[str] = set()
        q = deque([start])
        seen = {start}
        while q:
            s = q.popleft()
            if s == join or s in stop:
                continue
            region.add(s)
            if len(region) > JOIN_HORIZON:
                return None
            nxt = self.succ.get(s, [])
            if not nxt:
                return None
            for e in nxt:
                if e.to not in seen:
                    seen.add(e.to)
                    q.append(e.to)
        return region

    def _lines(self, region: set[str]) -> int:
        return sum(1 for s in region if self.stmts[s]["t"] in SAY_TYPES)

    def classify_decisions(self) -> None:
        """A decision is *flavor* iff all its branches converge on a common
        statement (the join) - within the decision's own label, or across labels
        when every branch stays short. Retry loops back to the decision count as
        converging, since the decision itself is never re-entered."""
        self.decisions: dict[str, dict[str, Any]] = {}
        self.pred: dict[str, list[str]] = defaultdict(list)
        for a, edges in self.succ.items():
            for e in edges:
                self.pred[e.to].append(a)

        for sid in self.reachable:
            out = self.succ.get(sid, [])
            if len(out) < 2:
                continue
            dists = [self._bounded_dist(e.to, sid) for e in out]
            # Branches that can loop back to the decision (ask-everything menus,
            # "not enough affection, choose again") do not pin the join down;
            # _region checks that each of their paths does reach it or loops.
            pinning = [d for d in dists if sid not in d] or dists
            common = set(pinning[0]).intersection(*pinning[1:])
            common.discard(sid)
            # Prefer points every branch reaches; pure ask-loops reach nothing
            # outside themselves, so the rest are still tried after those.
            candidates = sorted(common, key=lambda c: (
                sum(c not in d for d in dists), max(d[c] for d in pinning), sum(d[c] for d in pinning), c))

            join = None
            regions: list[set[str]] = [set() for _ in out]
            lead_in = self._lead_in(sid)
            for cand in candidates[:JOIN_CANDIDATES]:
                regs = [self._region(e.to, cand, lead_in) for e in out]
                if any(r is None for r in regs):
                    continue
                # Branches that pass through labels before rejoining are only
                # "the same scene" while they stay short; long label routes
                # that merge later (chapter ends) are real story branches.
                crosses = any(self.stmts[r]["t"] == "Label" for reg in regs for r in reg)
                if crosses and max(self._lines(reg) for reg in regs) > LABEL_FOLD_MAX_LINES:
                    break
                join, regions = cand, regs
                break

            branches = []
            for e, region in zip(out, regions):
                branches.append({"edge": e, "region": region})

            self.decisions[sid] = {
                "equal": join is not None,
                "branches": branches,
                "region": set().union(*regions),
                "exits": {join} if join is not None else set(),
            }

        # Flavor = equal branch outcomes and no structural decision nested inside.
        self.flavor: dict[str, dict[str, Any]] = {}
        for sid, d in self.decisions.items():
            if not d["equal"]:
                continue
            if any(r in self.decisions and not self.decisions[r]["equal"] for r in d["region"]):
                continue
            self.flavor[sid] = d

        # Each folded statement belongs to the outermost flavor decision.
        self.absorbed_by: dict[str, str] = {}
        for sid, d in sorted(self.flavor.items(), key=lambda kv: -len(kv[1]["region"])):
            if sid in self.absorbed_by:
                continue
            for r in d["region"]:
                self.absorbed_by.setdefault(r, sid)

    # ----------------------------------------------------- 3. segmentation

    def _rep(self, sid: str) -> str:
        """Representative statement on the folded graph."""
        while sid in self.absorbed_by:
            sid = self.absorbed_by[sid]
        return sid

    def build_folded(self) -> None:
        fsucc: dict[str, list[Edge]] = {}
        for sid in self.reachable:
            if sid in self.absorbed_by:
                continue
            if sid in self.flavor:
                edges = [Edge(self._rep(x), "seq") for x in sorted(self.flavor[sid]["exits"])]
            else:
                edges = [Edge(self._rep(e.to), e.kind, e.text, e.cond) for e in self.succ.get(sid, [])]
            # Drop self-loops created by folding and duplicate targets.
            dedup: dict[str, Edge] = {}
            for e in edges:
                if e.to == sid and sid in self.flavor:
                    continue
                if e.to in dedup:
                    prev = dedup[e.to]
                    if e.text and prev.text and e.text not in prev.text:
                        prev.text = prev.text + " / " + e.text
                    continue
                dedup[e.to] = Edge(e.to, e.kind, e.text, e.cond)
            fsucc[sid] = list(dedup.values())

        indeg: dict[str, int] = defaultdict(int)
        for sid, edges in fsucc.items():
            for e in edges:
                indeg[e.to] += 1
        preds_single: dict[str, str] = {}
        for sid, edges in fsucc.items():
            for e in edges:
                preds_single[e.to] = sid

        def is_start(s: str) -> bool:
            if s in self.root_kind:
                return True
            if indeg[s] != 1:
                return True
            p = preds_single[s]
            return len(fsucc.get(p, [])) != 1

        self.fsucc = fsucc
        self.chains: dict[str, list[str]] = {}
        self.chain_of: dict[str, str] = {}
        for s in fsucc:
            if not is_start(s):
                continue
            chain = [s]
            cur = s
            while len(fsucc.get(cur, [])) == 1:
                nxt = fsucc[cur][0].to
                if is_start(nxt) or nxt in self.chain_of or nxt == s:
                    break
                chain.append(nxt)
                cur = nxt
            self.chains[s] = chain
            for x in chain:
                self.chain_of[x] = s

        # Long linear runs are still split at label boundaries once a node holds
        # NODE_SOFT_LINES lines, so one card never swallows several scenes.
        for s, chain in list(self.chains.items()):
            head, part, acc = s, [], 0
            for x in chain:
                if part and acc >= NODE_SOFT_LINES and self.stmts[x]["t"] == "Label":
                    self.chains[head] = part
                    head, part, acc = x, [], 0
                part.append(x)
                acc += self._weight(x)
                self.chain_of[x] = head
            self.chains[head] = part

        # Cycles with no entry point (should not happen with roots) -> make starts.
        for s in fsucc:
            if s not in self.chain_of:
                self.chains[s] = [s]
                self.chain_of[s] = s

    def _weight(self, sid: str) -> int:
        """Lines a statement stands for on the folded graph (a flavor decision
        carries the dialogue of all its branches)."""
        if sid in self.flavor:
            return self._lines(self.flavor[sid]["region"])
        return 1 if self.stmts[sid]["t"] in SAY_TYPES else 0

    # -------------------------------------------------------- 4. content

    def _owner_labels(self) -> dict[str, str]:
        """Nearest label (by flow) that owns each statement."""
        owner: dict[str, str] = {}
        # Story labels claim statements before technical ones (gallery wrappers...).
        for name, sid in sorted(self.labels.items(), key=lambda kv: (is_technical_label(kv[0]), kv[0])):
            if sid not in self.stmts:
                continue
            q = deque([sid])
            seen = {sid}
            while q:
                s = q.popleft()
                owner.setdefault(s, name)
                for e in self.succ.get(s, []):
                    if e.to not in seen and self.stmts[e.to]["t"] != "Label":
                        seen.add(e.to)
                        q.append(e.to)
        return owner

    def _resolve_visual(self, st: dict[str, Any]) -> dict[str, Any] | None:
        img = st.get("img")
        if not img or img.get("expr"):
            return None
        name = img["name"]
        r = self.images.get(name)
        if r is None:
            parts = name.split()
            if parts:
                tag, attrs = parts[0], set(parts[1:])
                best = None
                for k, v in self.images.items():
                    kp = k.split()
                    if kp and kp[0] == tag and attrs <= set(kp[1:]):
                        if best is None or len(kp) < len(best[0]):
                            best = (kp, v)
                r = best[1] if best else None
        if not r or not r.get("file"):
            return None
        return {"name": name, "kind": r["kind"], "file": r["file"], "scene": st["t"] == "Scene"}

    def _say(self, st: dict[str, Any]) -> dict[str, Any]:
        return {"type": "say", "who": st.get("who"), "what": st.get("what")}

    def _flavor_beat(self, sid: str) -> dict[str, Any]:
        st = self.stmts[sid]
        d = self.flavor[sid]
        items = []
        for b in d["branches"]:
            e: Edge = b["edge"]
            effects, lines = [], 0
            for r in b["region"]:
                rs = self.stmts[r]
                if rs["t"] == "Python":
                    for line in (rs.get("code") or "").splitlines():
                        if RE_ASSIGN.match(line) and "renpy." not in line:
                            effects.append(line.strip())
                elif rs["t"] in SAY_TYPES:
                    lines += 1
            items.append({"text": e.text, "cond": e.cond, "effects": effects[:6], "lines": lines})
        kind = "choice" if st["t"] == "Menu" else "branch"
        return {"type": kind, "items": items}

    def build_nodes(self) -> StoryGraph:
        owner = self._owner_labels()
        nodes: dict[str, Node] = {}
        used_keys: set[str] = set()

        # Incoming edge text for titles of unlabeled nodes.
        incoming_text: dict[str, str] = {}
        for sid, edges in self.fsucc.items():
            for e in edges:
                if e.text and e.to not in incoming_text:
                    incoming_text[e.to] = e.text

        for start, chain in self.chains.items():
            labels: list[str] = []
            beats: list[dict[str, Any]] = []
            media: list[dict[str, Any]] = []
            lines = 0
            for sid in chain:
                st = self.stmts[sid]
                t = st["t"]
                if t == "Label":
                    labels.append(sid)
                if sid in self.flavor:
                    beat = self._flavor_beat(sid)
                    beats.append(beat)
                    lines += sum(i["lines"] for i in beat["items"])
                    for r in self.flavor[sid]["region"]:
                        if self.stmts[r]["t"] in ("Scene", "Show"):
                            v = self._resolve_visual(self.stmts[r])
                            if v and v["file"] not in {m["file"] for m in media}:
                                media.append(v)
                elif t in SAY_TYPES:
                    beats.append(self._say(st))
                    lines += 1
                elif t in ("Scene", "Show"):
                    v = self._resolve_visual(st)
                    if v:
                        if v["file"] not in {m["file"] for m in media}:
                            media.append(v)
                        beats.append({"type": "visual", **v})
                elif t == "Call" and sid in self.shared_refs:
                    for c in self.shared_refs[sid]:
                        beats.append({"type": "call", "label": c})

            if labels:
                key = labels[0]
                title = pretty_title(labels[0])
            else:
                parent = owner.get(start, "?")
                text = incoming_text.get(start)
                key = f"{parent}#{start.rsplit('|', 1)[-1]}"
                title = f"{pretty_title(parent)} · {text}" if text else pretty_title(parent)
            while key in used_keys:
                key += "'"
            used_keys.add(key)

            nodes[start] = Node(
                key=key, title=title, labels=labels, stmts=chain, beats=beats,
                media=media, cover=media[0] if media else None,
                root=self.root_kind.get(start), lines=lines,
            )

        # Edges between nodes (keyed by node key).
        key_of = {start: n.key for start, n in nodes.items()}
        for start, n in nodes.items():
            last = self.chains[start][-1]
            out: dict[str, dict[str, Any]] = {}
            for e in self.fsucc.get(last, []):
                tgt = key_of[self.chain_of[e.to]]
                if tgt in out:
                    continue
                out[tgt] = {"to": tgt, "kind": e.kind, "text": e.text, "cond": e.cond}
            members = list(self.chains[start])
            for sid in self.chains[start]:
                if sid in self.flavor:
                    members += list(self.flavor[sid]["region"])
            for sid in members:
                for c in self.shared_refs.get(sid, []):
                    tgt = key_of[self.chain_of[self._rep(c)]]
                    out.setdefault(tgt, {"to": tgt, "kind": "shared", "text": None, "cond": None})
                for c in self.string_refs.get(sid, []):
                    r = self._rep(c)
                    if r not in self.chain_of:
                        continue
                    tgt = key_of[self.chain_of[r]]
                    if tgt != n.key:
                        out.setdefault(tgt, {"to": tgt, "kind": "ref", "text": None, "cond": None})
            if last in self.dynamic_exits:
                out["?"] = {"to": None, "kind": "dynamic", "text": self.stmts[last].get("target"), "cond": None}
            n.out = list(out.values())

        # Covers: inherit the last visual of a single predecessor (one pass, in BFS order).
        preds: dict[str, list[str]] = defaultdict(list)
        by_key = {n.key: n for n in nodes.values()}
        for n in nodes.values():
            for e in n.out:
                if e["to"]:
                    preds[e["to"]].append(n.key)
        order = self._bfs_keys(by_key)
        for k in order:
            n = by_key[k]
            if n.cover is None and len(preds[k]) == 1:
                p = by_key[preds[k][0]]
                if p.media:
                    n.cover = dict(p.media[-1], inherited=True)
                elif p.cover:
                    n.cover = dict(p.cover, inherited=True)

        # Statement -> node key (including folded statements).
        stmt_to_node: dict[str, str] = {}
        for start, chain in self.chains.items():
            k = key_of[start]
            for sid in chain:
                stmt_to_node[sid] = k
        for sid, rep in self.absorbed_by.items():
            r = self._rep(rep)
            if r in self.chain_of:
                stmt_to_node[sid] = key_of[self.chain_of[r]]

        node_map = {n.key: n for n in nodes.values()}
        roots = [key_of[s] for s, kind in self.root_kind.items() if s in key_of]
        n_struct = sum(1 for d in self.decisions.values() if d["equal"] is False)
        stats = {
            "labels_total": len(self.labels),
            "labels_in_graph": sum(len(n.labels) for n in node_map.values()),
            "stmts_reachable": len(self.reachable),
            "decisions": len(self.decisions),
            "decisions_structural": n_struct,
            "decisions_flavor": len(self.flavor),
            "nodes": len(node_map),
            "edges": sum(len(n.out) for n in node_map.values()),
            "roots": {k: sum(1 for v in self.root_kind.values() if v == k) for k in ("start", "shared", "orphan")},
            "nodes_with_cover": sum(1 for n in node_map.values() if n.cover),
        }
        return StoryGraph(nodes=node_map, stmt_to_node=stmt_to_node, roots=roots, stats=stats)

    def _bfs_keys(self, by_key: dict[str, Node]) -> list[str]:
        order, seen = [], set()
        q = deque(k for k, n in by_key.items() if n.root)
        seen.update(q)
        while q:
            k = q.popleft()
            order.append(k)
            for e in by_key[k].out:
                t = e["to"]
                if t and t not in seen:
                    seen.add(t)
                    q.append(t)
        order.extend(k for k in by_key if k not in seen)
        return order


def build_graph(ex: Export) -> StoryGraph:
    b = _Builder(ex)
    b.build_cfg()
    b.compute_roots()
    b.classify_decisions()
    b.build_folded()
    return b.build_nodes()
