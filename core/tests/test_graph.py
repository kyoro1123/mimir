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
    return {"schema": 1, "stmts": stmts, "labels": {name: name for name in labels}, "images": {}}


def build(stmts, labels):
    g = build_graph(export(stmts, labels))
    simplify(g)
    return g


def test_one_node_per_label():
    stmts = {
        "start": label("s1"), "s1": say("j1"), "j1": jump("b"),
        "b": label("s2"), "s2": say("j2"), "j2": jump("c"),
        "c": label("s3"), "s3": say("r"), "r": ret(),
    }
    g = build(stmts, ["start", "b", "c"])
    assert list(g.nodes) == ["start", "b", "c"]
    assert [e["to"] for e in g.nodes["start"].out] == ["b"]
    assert g.nodes["b"].lines == 1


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
    # Choice A adds a scene inline, choice B skips it; both then reach `next`:
    # the menu stays inside `start`, which simply continues to `next`.
    stmts = {
        "start": label("m"),
        "m": menu([("Watch", "w1"), ("Skip", "js")], n="jn"),
        "w1": say("jn", "watching"),
        "js": jump("next"), "jn": jump("next"),
        "next": label("sn"), "sn": say("r"), "r": ret(),
    }
    g = build(stmts, ["start", "next"])
    assert list(g.nodes) == ["start", "next"]
    assert [b["type"] for b in g.nodes["start"].beats] == ["choice"]
    assert g.nodes["start"].out == [{"to": "next", "kind": "seq", "text": None, "cond": None, "steps": []}]


def test_statement_to_node_covers_folded_statements():
    stmts = {
        "start": label("m"),
        "m": menu([("Nice", "a1"), ("Cool", "b1")], n="after"),
        "a1": say("after"), "b1": say("after"), "after": say("r"), "r": ret(),
    }
    g = build(stmts, ["start"])
    assert g.stmt_to_node["a1"] == "start"
    assert g.stmt_to_node["after"] == "start"


def iff(entries, n=None):
    return {"t": "If", "f": "game/t.rpy", "l": 1, "n": n,
            "entries": [{"cond": c, "b": b} for c, b in entries]}


def test_menu_into_labels_is_structural_with_choice_text_on_edges():
    # Each choice jumps to a scene label of its own: those are nodes.
    stmts = {
        "start": label("m"),
        "m": menu([("Amina", "ja"), ("Kim", "jk")]),
        "ja": jump("amina"), "jk": jump("kim"),
        "amina": label("sa"), "sa": say("je", "amina"), "kim": label("sk"), "sk": say("je2", "kim"),
        "je": jump("end"), "je2": jump("end"),
        "end": label("se"), "se": say("r"), "r": ret(),
    }
    g = build(stmts, ["start", "amina", "kim", "end"])
    assert set(g.nodes) == {"start", "amina", "kim", "end"}
    assert {e["to"]: e["text"] for e in g.nodes["start"].out} == {"amina": "Amina", "kim": "Kim"}


def test_retry_loop_back_to_menu_is_flavor():
    # "Not enough affection - choose again" jumps back to the menu label.
    stmts = {
        "start": label("s0"), "s0": say("pick"),
        "pick": label("m"),
        "m": menu([("Amina", "if"), ("Rock", "rock")], n="end"),
        "if": iff([("bond >= 6", "yes"), ("True", "no")], n="end"),
        "yes": say("end", "deal"), "no": say("back", "hell no"), "back": jump("pick"),
        "rock": say("end", "rock"),
        "end": label("se"), "se": say("r"), "r": ret(),
    }
    g = build(stmts, ["start", "pick", "end"])
    assert list(g.nodes) == ["start", "pick", "end"]
    pick = g.nodes["pick"]
    assert [b["type"] for b in pick.beats] == ["choice"]
    assert [e["to"] for e in pick.out] == ["end"]


def test_ask_everything_loop_is_flavor():
    stmts = {
        "start": label("ask"),
        "ask": menu([("Who?", "q1"), ("Why?", "q2"), ("Done.", "done")]),
        "q1": say("b1", "someone"), "b1": jump("start"),
        "q2": say("b2", "because"), "b2": jump("start"),
        "done": say("r", "bye"), "r": ret(),
    }
    g = build(stmts, ["start"])
    assert list(g.nodes) == ["start"]
    assert g.nodes["start"].lines == 3


def test_exit_edges_carry_the_in_node_choice():
    # A menu inside the label: one choice continues, one leaves for `secret`.
    stmts = {
        "start": label("m"),
        "m": menu([("Stay", "s1"), ("Follow her", "f1")], n="after"),
        "s1": say("after", "staying"), "f1": say("jf", "following"), "jf": jump("secret"),
        "after": say("r"), "r": ret(),
        "secret": label("ss"), "ss": say("rs"), "rs": ret(),
    }
    g = build(stmts, ["start", "secret"])
    assert g.nodes["start"].out == [
        {
            "to": "secret",
            "kind": "choice",
            "text": "Follow her",
            "cond": None,
            "steps": [{"kind": "choice", "text": "Follow her", "cond": None}],
        }
    ]


def test_long_label_routes_that_merge_later_stay_branches():
    long_a = {f"a{i}": say(f"a{i+1}") for i in range(90)}
    long_a["a90"] = jump("end")
    stmts = {
        "start": label("m"),
        "m": menu([("Route A", "ja"), ("Route B", "jb")]),
        "ja": jump("route_a"), "jb": jump("route_b"),
        "route_a": label("a0"), **long_a,
        "route_b": label("sb"), "sb": say("jbe"), "jbe": jump("end"),
        "end": label("se"), "se": say("r"), "r": ret(),
    }
    g = build(stmts, ["start", "route_a", "route_b", "end"])
    assert {"start", "route_a", "route_b", "end"} <= set(g.nodes)


def test_init_statement_inside_the_story_is_a_step():
    # `default x = 0` between two lines: the agent exports it as a pass-through step.
    stmts = {
        "start": label("s1"), "s1": say("d"),
        "d": {"t": "Default", "init": True, "f": "game/t.rpy", "l": 1, "n": "next"},
        "next": label("s2"), "s2": say("r"), "r": ret(),
    }
    g = build(stmts, ["start", "next"])
    assert [e["to"] for e in g.nodes["start"].out] == ["next"]
    assert g.nodes["next"].root is None  # reached, not an orphan


def test_called_screen_buttons_are_branches():
    # A map: `call screen town` whose buttons jump to two places.
    stmts = {
        "start": label("cs"),
        "cs": {"t": "UserStatement", "f": "game/t.rpy", "l": 1, "n": None, "line": "call screen town with dissolve"},
        "shop": label("s1"), "s1": say("r1"), "r1": ret(),
        "park": label("s2"), "s2": say("r2"), "r2": ret(),
    }
    ex = export(stmts, ["start", "shop", "park"])
    ex["screens"] = {"town": [{"action": "Jump", "target": "shop"}, {"action": "Jump", "target": "park"}],
                     "hud": [{"action": "Jump", "target": "park"}]}
    g = build_graph(ex)
    simplify(g)
    assert {(e["to"], e["kind"]) for e in g.nodes["start"].out} == {("shop", "screen"), ("park", "screen")}
    assert g.nodes["shop"].root is None and g.nodes["park"].root is None



def test_condition_variables():
    from mimir_core.impact import _cond_vars

    assert _cond_vars("kim.love >= 5 and not store.broke and name == 'kim'") == {"kim.love", "broke", "name"}
    assert _cond_vars('callable(f) and int(getattr(store, "quest", 0)) == 4 and g(x, left=True)') == {"f", "quest", "x"}


def test_exit_edges_list_their_branch_steps():
    stmts = {
        "start": label("m"),
        "m": menu([("Kiss", "if"), ("Leave", "jl")]),
        "if": iff([("kim_love >= 5", "jk"), ("True", "jl2")]),
        "jk": jump("kiss"),
        "jl": jump("leave"),
        "jl2": jump("leave"),
        "kiss": label("s1"),
        "s1": say("r1"),
        "r1": ret(),
        "leave": label("s2"),
        "s2": say("r2"),
        "r2": ret(),
    }
    g = build(stmts, ["start", "kiss", "leave"])
    kiss = next(e for e in g.nodes["start"].out if e["to"] == "kiss")
    assert [(s["kind"], s["text"], s["cond"]) for s in kiss["steps"]] == [
        ("choice", "Kiss", None),
        ("condition", None, "kim_love >= 5"),
    ]
