"""Which in-node (flavor) choices matter later?

A flavor choice does not change where the story goes *now*, but its effects
(`$ love_kim += 1`) may be tested by a condition somewhere else. We index every
variable read by a condition (if / elif / while / menu item conditions) and mark
choice items whose effects assign such a variable, listing the nodes where it is
checked. Node-level counters feed the card badges.
"""

from __future__ import annotations

import keyword
import re
from collections import defaultdict
from typing import Any

from .export import Export
from .graph import RE_ASSIGN, StoryGraph

RE_IDENT = re.compile(r"(?<![\w.'\"])([A-Za-z_]\w*(?:\.[A-Za-z_]\w*)*)")
NOT_VARS = set(keyword.kwlist) | {
    "True", "False", "None", "len", "renpy", "store", "persistent", "int", "str", "min", "max",
    "abs", "any", "all", "sum", "set", "list", "dict", "range", "_return",
}
MAX_PLACES = 6


RE_STORE_GETATTR = re.compile(r"""getattr\(\s*store\s*,\s*['"](\w+)['"]""")


def _cond_vars(cond: str | None) -> set[str]:
    """Variables a condition reads. Called names (functions) and keyword
    arguments are not variables; `getattr(store, "x", ...)` reads `x`."""
    if not cond or cond == "True":
        return set()
    out = set(RE_STORE_GETATTR.findall(cond))
    # Drop string literals so 'kim' in "..." is not read as a variable.
    cond = re.sub(r"""(['"]).*?\1""", "", cond)
    for m in RE_IDENT.finditer(cond):
        name = m.group(1).removeprefix("store.")
        after = cond[m.end():].lstrip()
        called_or_keyword = after.startswith("(") or (after.startswith("=") and not after.startswith("=="))
        if name.split(".")[0] in NOT_VARS or called_or_keyword:
            continue
        out.add(name)
    return out


def annotate_impact(g: StoryGraph, ex: Export) -> dict[str, int]:
    # variable -> node keys whose conditions read it
    readers: dict[str, list[str]] = defaultdict(list)
    for sid, st in ex["stmts"].items():
        conds: list[str | None] = []
        if st["t"] == "If":
            conds = [e.get("cond") for e in st.get("entries", [])]
        elif st["t"] == "While":
            conds = [st.get("cond")]
        elif st["t"] == "Menu":
            conds = [i.get("cond") for i in st.get("items", [])]
        if not conds:
            continue
        key = g.stmt_to_node.get(sid)
        if key not in g.nodes:
            continue
        for c in conds:
            for v in _cond_vars(c):
                if key not in readers[v]:
                    readers[v].append(key)

    writers: dict[str, list[str]] = defaultdict(list)
    for sid, st in ex["stmts"].items():
        key = g.stmt_to_node.get(sid)
        if st["t"] != "Python" or key not in g.nodes:
            continue
        for line in (st.get("code") or "").splitlines():
            m = RE_ASSIGN.match(line)
            if m:
                var = m.group(1).removeprefix("store.")
                if key not in writers[var]:
                    writers[var].append(key)
    g.readers, g.writers = dict(readers), dict(writers)

    key_items = 0
    for node in g.nodes.values():
        choices = 0
        key_choices = 0
        for beat in node.beats:
            if beat["type"] not in ("choice", "branch"):
                continue
            if beat["type"] == "choice":
                choices += 1
            beat_is_key = False
            for item in beat["items"]:
                places: list[dict[str, Any]] = []
                for line in item.get("effects", []):
                    m = RE_ASSIGN.match(line)
                    if not m:
                        continue
                    var = m.group(1).removeprefix("store.")
                    for k in readers.get(var, []):
                        if k == node.key or any(p["key"] == k for p in places):
                            continue
                        places.append({"key": k, "title": g.nodes[k].title, "var": var})
                if places:
                    item["impacts"] = places[:MAX_PLACES]
                    beat_is_key = True
                    key_items += 1
            if beat_is_key:
                beat["key"] = True
                key_choices += 1
        node.choices = choices
        node.key_choices = key_choices

    stats = {
        "condition_vars": len(readers),
        "key_choice_items": key_items,
        "nodes_with_key_choices": sum(1 for n in g.nodes.values() if n.key_choices),
    }
    g.stats["impact"] = stats
    return stats


def node_vars(g: StoryGraph, key: str) -> list[dict[str, Any]]:
    """Variables a node's branches test or its choices change, with the other
    nodes that test (`readers`) and change (`writers`) them."""
    n = g.nodes[key]
    names: set[str] = set()
    for e in n.out:
        for step in e.get("steps") or []:
            names |= _cond_vars(step["cond"])
        names |= _cond_vars(e.get("cond"))
    for beat in n.beats:
        for item in beat.get("items", []):
            names |= _cond_vars(item.get("cond"))
            for line in item.get("effects", []):
                m = RE_ASSIGN.match(line)
                if m:
                    names.add(m.group(1).removeprefix("store."))
    return [
        {
            "name": v,
            "readers": [k for k in g.readers.get(v, []) if k != key],
            "writers": [k for k in g.writers.get(v, []) if k != key],
        }
        for v in sorted(names)
    ]
