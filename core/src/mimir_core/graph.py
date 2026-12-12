"""Branch-aware story graph (design doc §3).

Pipeline:
  1. Statement CFG from the raw export (calls resolved: single-site callees are
     inlined, multi-site callees become "shared" subgraphs).
  2. Classify every decision (Menu / If / While). A decision is *flavor* when
     every path of every branch rejoins (or loops back to it) without passing
     another story label; it is folded, with its branches, into one
     super-statement shown inside the node. Otherwise it is *structural*.
  3. One node per story label: a node owns what its label reaches before the
     next story label. Edges leaving a node carry the in-node choice or
     condition that leads to them.

Later passes: simplify.py (routers, empty roots), impact.py (choices that
matter later), groups.py (scene groups).
"""

from __future__ import annotations

import re
from collections import defaultdict, deque
from dataclasses import dataclass, field
from typing import Any

from .export import Export

# Edge kinds that are story flow; "shared" (a scene called from several places)
# and "ref" (a label named in code) are annotations on top of it. "screen" is a
# button of a called screen (a map, a custom menu) that jumps to a label.
FLOW_KINDS = frozenset({"seq", "jump", "choice", "condition", "call", "dynamic", "screen"})
# Statement types whose branches make a decision.
DECISION_TYPES = {"Menu", "If", "While"}
SAY_TYPES = {"Say", "TranslateSay"}
# Convergence search depth (statements) and join candidates tried per decision.
JOIN_HORIZON = 400
JOIN_CANDIDATES = 4

# Labels that are never part of the story graph.
TECHNICAL_LABELS = {
    "splashscreen", "before_main_menu", "main_menu", "after_load", "after_warp",
    "quit", "after_quit",
}

RE_PY_JUMP = re.compile(r"""renpy\.jump\(\s*['"]([^'"]+)['"]""")
# `call screen NAME` waits for the player; `show screen` (HUDs, phone buttons) does not.
RE_CALL_SCREEN = re.compile(r"""^call\s+screen\s+(\w+)""")
RE_PY_CALL_SCREEN = re.compile(r"""renpy\.call_screen\(\s*['"](\w+)['"]""")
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
    """A statement-level edge while building; nodes carry plain dicts."""

    to: str
    kind: str  # one of FLOW_KINDS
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
    loop: bool = False  # flow comes back to this label (retry / hub loops)
    file: str | None = None  # source position of the label
    line: int | None = None
    group: str | None = None  # scene group id (groups.py)
    choices: int = 0  # in-node (flavor) menus
    key_choices: int = 0  # ... whose effects are tested by a condition elsewhere

    def to_json(self) -> dict[str, Any]:
        return {
            "key": self.key, "title": self.title, "labels": self.labels, "root": self.root,
            "lines": self.lines, "loop": self.loop, "choices": self.choices,
            "key_choices": self.key_choices, "file": self.file, "line": self.line, "group": self.group,
            "cover": self.cover, "media": self.media, "out": self.out,
        }


@dataclass
class StoryGraph:
    nodes: dict[str, Node]
    stmt_to_node: dict[str, str]
    roots: list[str]
    stats: dict[str, Any]
    groups: list[dict[str, Any]] = field(default_factory=list)
    # Variable -> keys of the nodes whose conditions read it / whose code assigns it.
    readers: dict[str, list[str]] = field(default_factory=dict)
    writers: dict[str, list[str]] = field(default_factory=dict)

    def to_json(self) -> dict[str, Any]:
        return {
            "nodes": [n.to_json() for n in self.nodes.values()],
            "groups": self.groups,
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
        # Labels each screen's buttons jump to (Jump / Call / Start actions).
        self.screen_targets: dict[str, list[str]] = {
            name: [t["target"] for t in acts if t["action"] != "Replay"]
            for name, acts in ex.get("screens", {}).items()
        }
        self.dynamic_exits: set[str] = set()
        self.shared_refs: dict[str, list[str]] = defaultdict(list)  # call stmt -> callee label stmts
        self.string_refs: dict[str, list[str]] = defaultdict(list)  # python stmt -> label stmts named in it
        self.label_name: dict[str, str] = {sid: name for name, sid in self.labels.items()}

    def is_boundary(self, sid: str) -> bool:
        """A story label: it starts a node. Technical labels and subroutines
        called from a single place belong to whoever reaches them."""
        name = self.label_name.get(sid)
        return (
            name is not None
            and self.stmts[sid]["t"] == "Label"
            and not is_technical_label(name)
            and sid not in self.inline_callee
        )

    # ------------------------------------------------------------------ 1. CFG

    def _label_stmt(self, name: str | None) -> str | None:
        if name is None:
            return None
        sid = self.labels.get(name)
        return sid if sid in self.stmts else None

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
        for s in stmts.values():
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
                    self.dynamic_exits.add(sid)  # target computed at run time: an open exit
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
                    edges.append(Edge(n, "condition", text=f"not ({s.get('cond')})", cond=None))
            else:
                screens = []
                if t == "UserStatement":
                    m = RE_CALL_SCREEN.match(s.get("line") or "")
                    screens = [m.group(1)] if m else []
                elif t == "Python":
                    screens = RE_PY_CALL_SCREEN.findall(s.get("code") or "")
                for name in screens:
                    for target in self.screen_targets.get(name, []):
                        tgt = self._label_stmt(target)
                        if tgt and all(e.to != tgt for e in edges):
                            edges.append(Edge(tgt, "screen", text=name))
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

    def _has_dialogue(self, label_sid: str) -> bool:
        """Does the subroutine starting at this label say anything (raw flow)?"""
        seen = {label_sid}
        q = deque([label_sid])
        while q:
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

    def _bounded_dist(self, start: str, stop: set[str]) -> dict[str, int]:
        """BFS distances from `start` (up to JOIN_HORIZON steps), not going on
        past `stop` (the decision, its lead-in and its home label)."""
        dist = {start: 0}
        q = deque([start])
        while q:
            s = q.popleft()
            if s in stop or dist[s] >= JOIN_HORIZON:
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

    def classify_decisions(self) -> None:
        """A decision is *flavor* iff every path of every branch reaches a common
        statement (the join) without passing through another story label.
        Paths back to the decision (retry and ask-everything loops) count as
        converging. Flavor decisions are shown inside their node."""
        self.decisions: dict[str, dict[str, Any]] = {}
        self.pred: dict[str, list[str]] = defaultdict(list)
        for a, edges in self.succ.items():
            for e in edges:
                self.pred[e.to].append(a)

        # Home label of every statement: the story label it is read under.
        home: dict[str, str] = {}
        for b in sorted(s for s in self.reachable if s in self.root_kind or self.is_boundary(s)):
            q = deque([b])
            while q:
                s = q.popleft()
                if s in home:
                    continue
                home[s] = b
                for e in self.succ.get(s, []):
                    if e.to not in home and not self.is_boundary(e.to):
                        q.append(e.to)

        for sid in self.reachable:
            out = self.succ.get(sid, [])
            if len(out) < 2:
                continue
            # Coming back to the decision, its lead-in or its own label is a
            # loop inside the node ("not enough affection, choose again").
            stop = self._lead_in(sid)
            if sid in home:
                stop.add(home[sid])
            dists = [self._bounded_dist(e.to, stop) for e in out]
            # Looping branches do not pin the join down; _region checks that
            # each of their paths does reach it or loops.
            pinning = [d for d in dists if not stop.intersection(d)] or dists
            common = set(pinning[0]).intersection(*pinning[1:])
            common -= stop
            # Prefer points every branch reaches; pure ask-loops reach nothing
            # outside themselves, so the rest are still tried after those.
            candidates = sorted(common, key=lambda c: (
                sum(c not in d for d in dists), max(d[c] for d in pinning), sum(d[c] for d in pinning), c))

            join = None
            regions: list[set[str]] = [set() for _ in out]
            for cand in candidates[:JOIN_CANDIDATES]:
                regs = [self._region(e.to, cand, stop) for e in out]
                if any(r is None for r in regs):
                    continue
                # A branch that goes through another story label is a real
                # branch: that label is a node of its own.
                if any(self.is_boundary(r) for reg in regs for r in reg):
                    break
                join, regions = cand, regs
                break

            branches = [{"edge": e, "region": r} for e, r in zip(out, regions, strict=True)]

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

        self.fsucc = fsucc

        # Every story label (and every root) starts a node; the node owns what
        # its label reaches before the next story label, in reading order.
        heads = {sid for sid in fsucc if sid in self.root_kind or self.is_boundary(sid)}
        # Reading order: breadth-first from the roots (start first).
        rank: dict[str, int] = {}
        q = deque(r for r in self.root_kind if r in fsucc)
        rank.update((r, i) for i, r in enumerate(q))
        while q:
            s = q.popleft()
            for e in fsucc.get(s, []):
                if e.to not in rank:
                    rank[e.to] = len(rank)
                    q.append(e.to)
        self.heads = sorted(heads, key=lambda h: (rank.get(h, len(rank)), h))
        head_set = heads
        self.owner: dict[str, str] = {}
        self.members: dict[str, list[str]] = {}
        # Exit context: the in-node branch (choice text / condition) that leads
        # to a statement, so edges out of the node carry the player's choice.
        self.ctx: dict[str, tuple[str, str | None, str | None] | None] = {}
        indeg: dict[str, int] = defaultdict(int)
        for edges in fsucc.values():
            for e in edges:
                indeg[e.to] += 1
        for head in self.heads:
            order: list[str] = []
            stack: list[tuple[str, Any]] = [(head, None)]
            while stack:
                sid, ctx = stack.pop()
                if sid in self.owner:
                    continue
                self.owner[sid] = head
                self.ctx[sid] = ctx
                order.append(sid)
                for e in reversed(fsucc.get(sid, [])):
                    if e.to in head_set or e.to in self.owner:
                        continue
                    # Where in-node branches rejoin, no single choice led here.
                    nctx = None if indeg[e.to] > 1 else self._branch_ctx(ctx, e, len(fsucc.get(sid, [])))
                    stack.append((e.to, nctx))
            self.members[head] = order

    @staticmethod
    def _branch_ctx(ctx: Any, e: Edge, fanout: int) -> Any:
        """(kind, joined text, last condition, steps): the branch decisions on
        the way from the node's start, each step a choice / condition / screen."""
        if fanout < 2 or e.kind not in ("choice", "condition", "screen"):
            return ctx
        text = e.text if not ctx or not ctx[1] else f"{ctx[1]} → {e.text}"
        # A step's `cond` is the expression that must hold (None: none, or an
        # else branch); `text` is what the player sees (choice, screen).
        cond = e.cond if e.cond != "True" else None
        if e.kind == "condition" and cond is None and e.text not in (None, "else"):
            cond = e.text  # the fall-through past an `if`: "not (...)"
        step = {"kind": e.kind, "text": None if e.kind == "condition" else e.text, "cond": cond}
        steps = (ctx[3] if ctx else ()) + (step,)
        return (e.kind, text, e.cond, steps)

    # -------------------------------------------------------- 4. content

    def _resolve_visual(self, st: dict[str, Any]) -> dict[str, Any] | None:
        img = st.get("img")
        if not img or img.get("expr"):
            return None
        name = img["name"]
        r = self.images.get(name)
        if r is None and name.split():
            # Ren'Py picks the image with this tag and the fewest extra attributes.
            tag, *attrs = name.split()
            matches = [k.split() for k in self.images]
            matches = [kp for kp in matches if kp and kp[0] == tag and set(attrs) <= set(kp[1:])]
            r = self.images[" ".join(min(matches, key=len))] if matches else None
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
        nodes: dict[str, Node] = {}
        key_of: dict[str, str] = {}
        for head in self.heads:
            name = self.label_name.get(head) or head
            key_of[head] = name

        for head in self.heads:
            members = self.members[head]
            labels: list[str] = []
            beats: list[dict[str, Any]] = []
            media: list[dict[str, Any]] = []
            lines = 0
            for sid in members:
                st = self.stmts[sid]
                t = st["t"]
                if t == "Label" and sid in self.label_name:
                    labels.append(self.label_name[sid])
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
                        beats.append({"type": "call", "label": self.label_name.get(c, c)})

            key = key_of[head]
            nodes[head] = Node(
                key=key, title=pretty_title(key), labels=labels, stmts=members, beats=beats,
                media=media, cover=media[0] if media else None,
                root=self.root_kind.get(head), lines=lines,
                file=self.stmts[head].get("f"), line=self.stmts[head].get("l"),
            )

        def node_of(sid: str) -> str | None:
            h = sid if sid in key_of else self.owner.get(self._rep(sid))
            return key_of.get(h) if h else None

        # Edges: every flow step that leaves the node (or re-enters its label).
        for head, n in nodes.items():
            out: dict[str, dict[str, Any]] = {}
            folded = list(n.stmts)
            for sid in n.stmts:
                if sid in self.flavor:
                    folded += list(self.flavor[sid]["region"])
            for sid in n.stmts:
                for e in self.fsucc.get(sid, []):
                    internal = e.to in self.owner and self.owner[e.to] == head and e.to != head
                    if internal:
                        continue
                    tgt = node_of(e.to)
                    if tgt is None:
                        continue
                    if tgt == n.key:
                        n.loop = True
                        continue
                    ctx = self._branch_ctx(self.ctx.get(sid), e, len(self.fsucc.get(sid, [])))
                    kind = e.kind
                    if ctx and kind not in ("dynamic", "call", "screen"):
                        kind = ctx[0]
                    text, cond, steps = (ctx[1], ctx[2], list(ctx[3])) if ctx else (e.text, e.cond, [])
                    if tgt in out:
                        prev = out[tgt]
                        if text and prev["text"] and text not in prev["text"]:
                            prev["text"] = prev["text"] + " / " + text
                        continue
                    out[tgt] = {"to": tgt, "kind": kind, "text": text, "cond": cond, "steps": steps}
                if sid in self.dynamic_exits:
                    out.setdefault("?" + sid, {"to": None, "kind": "dynamic",
                                               "text": self.stmts[sid].get("target"), "cond": None})
            for sid in folded:
                for c in self.shared_refs.get(sid, []):
                    tgt = node_of(c)
                    if tgt and tgt != n.key:
                        out.setdefault(tgt, {"to": tgt, "kind": "shared", "text": None, "cond": None})
                for c in self.string_refs.get(sid, []):
                    tgt = node_of(c)
                    if tgt and tgt != n.key:
                        out.setdefault(tgt, {"to": tgt, "kind": "ref", "text": None, "cond": None})
            n.out = list(out.values())

        # Covers: inherit the last visual of a single predecessor (one pass, in BFS order).
        preds: dict[str, list[str]] = defaultdict(list)
        by_key = {n.key: n for n in nodes.values()}
        for n in nodes.values():
            for e in n.out:
                if e["to"] and e["kind"] not in ("ref", "shared"):
                    preds[e["to"]].append(n.key)
        for k in self._bfs_keys(by_key):
            n = by_key[k]
            if n.cover is None and len(preds[k]) == 1:
                p = by_key[preds[k][0]]
                if p.media:
                    n.cover = dict(p.media[-1], inherited=True)
                elif p.cover:
                    n.cover = dict(p.cover, inherited=True)

        # Statement -> node key (folded statements included).
        stmt_to_node: dict[str, str] = {}
        for sid, head in self.owner.items():
            stmt_to_node[sid] = key_of[head]
        for sid in self.absorbed_by:
            k = node_of(sid)
            if k:
                stmt_to_node[sid] = k

        roots = [key_of[s] for s in self.root_kind if s in key_of]
        n_struct = sum(1 for d in self.decisions.values() if d["equal"] is False)
        stats = {
            "labels_total": len(self.labels),
            "labels_in_graph": sum(len(n.labels) for n in by_key.values()),
            "stmts_reachable": len(self.reachable),
            "decisions": len(self.decisions),
            "decisions_structural": n_struct,
            "decisions_flavor": len(self.flavor),
            "nodes": len(by_key),
            "edges": sum(len(n.out) for n in by_key.values()),
            "roots": {k: sum(1 for v in self.root_kind.values() if v == k) for k in ("start", "shared", "orphan")},
            "nodes_with_cover": sum(1 for n in by_key.values() if n.cover),
        }
        return StoryGraph(nodes=by_key, stmt_to_node=stmt_to_node, roots=roots, stats=stats)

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
