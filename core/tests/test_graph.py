"""Core aggregation rules on tiny synthetic exports."""

from mimir_core.graph import build_graph
from mimir_core.simplify import simplify


def say(n, what="..."):
    return {"t": "TranslateSay", "f": "game/t.rpy", "l": 1, "n": n, "who": "a", "what": what}


def label(n):
    return {"t": "Label", "f": "game/t.rpy", "l": 1, "n": n}


def jump(target):
    return {"t": "Jump", "f": "game/t.rpy", "l": 1, "n": None, "target": target, "expr": False}


def ret():
    return {"t": "Return", "f": "game/t.rpy", "l": 1, "n": None}


def menu(items, n=None):
    return {"t": "Menu", "f": "game/t.rpy", "l": 1, "n": n,
            "items": [{"text": t, "cond": None, "b": b, "caption": False} for t, b in items]}


def export(stmts, labels):
    return {"schema": 1, "stmts": stmts, "labels": {l: l for l in labels}, "images": {}}


def build(stmts, labels):
    g = build_graph(export(stmts, labels))
    simplify(g)
    return g


def test_linear_labels_merge_into_one_node():
    stmts = {
        "start": label("s1"), "s1": say("j1"), "j1": jump("b"),
        "b": label("s2"), "s2": say("j2"), "j2": jump("c"),
        "c": label("s3"), "s3": say("r"), "r": ret(),
    }
    g = build(stmts, ["start", "b", "c"])
    assert len(g.nodes) == 1
    assert g.nodes["start"].labels == ["start", "b", "c"]
    assert g.nodes["start"].lines == 3


def test_flavor_menu_is_folded():
    # Two inline replies that rejoin before any label: no branch in the graph.
    stmts = {
        "start": label("m"),
        "m": menu([("Nice", "a1"), ("Cool", "b1")], n="after"),
        "a1": say("after", "nice!"), "b1": say("after", "cool!"),
        "after": say("r", "moving on"), "r": ret(),
    }
    g = build(stmts, ["start"])
    assert len(g.nodes) == 1
    node = g.nodes["start"]
    choice = [b for b in node.beats if b["type"] == "choice"]
    assert choice and [i["text"] for i in choice[0]["items"]] == ["Nice", "Cool"]


def test_structural_menu_splits():
    stmts = {
        "start": label("s0"), "s0": say("m"),
        "m": menu([("Beach", "jb"), ("Home", "jh")]),
        "jb": jump("beach"), "jh": jump("home"),
        "beach": label("sb"), "sb": say("rb"), "rb": ret(),
        "home": label("sh"), "sh": say("rh"), "rh": ret(),
    }
    g = build(stmts, ["start", "beach", "home"])
    assert set(g.nodes) == {"start", "beach", "home"}
    texts = {e["to"]: e["text"] for e in g.nodes["start"].out}
    assert texts == {"beach": "Beach", "home": "Home"}


def test_branch_that_skips_content_but_reaches_same_label_is_flavor():
    # Choice A adds a scene inline, choice B skips it; both then reach `next`.
    stmts = {
        "start": label("m"),
        "m": menu([("Watch", "w1"), ("Skip", "js")], n="jn"),
        "w1": say("jn", "watching"),
        "js": jump("next"), "jn": jump("next"),
        "next": label("sn"), "sn": say("r"), "r": ret(),
    }
    g = build(stmts, ["start", "next"])
    assert len(g.nodes) == 1


def test_statement_to_node_covers_folded_statements():
    stmts = {
        "start": label("m"),
        "m": menu([("Nice", "a1"), ("Cool", "b1")], n="after"),
        "a1": say("after"), "b1": say("after"), "after": say("r"), "r": ret(),
    }
    g = build(stmts, ["start"])
    assert g.stmt_to_node["a1"] == "start"
    assert g.stmt_to_node["after"] == "start"
