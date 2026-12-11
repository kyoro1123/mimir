"""Scene groups: contiguous runs of related labels in a source file."""

import mimir_core.groups as groups
from mimir_core.graph import Node, StoryGraph
from mimir_core.groups import assign_groups


def graph(spec: dict[str, list[str]], file_of=lambda k: "script.rpy") -> StoryGraph:
    """Labels in `spec` order are written top to bottom in their file."""
    nodes = {
        k: Node(key=k, title=k.replace("_", " "), labels=[k], stmts=[], lines=10, file=file_of(k), line=i * 10,
                out=[{"to": t, "kind": "jump", "text": None, "cond": None} for t in outs])
        for i, (k, outs) in enumerate(spec.items())
    }
    return StoryGraph(nodes=nodes, stmt_to_node={}, roots=[], stats={})


def group_of(g: StoryGraph) -> dict[str, str | None]:
    return {k: n.group for k, n in g.nodes.items()}


def test_names_play_no_part():
    # A scene of meaningless names: a choice with three outcomes that rejoin.
    g = graph({"qx": ["a7", "zz", "k2"], "a7": ["m0"], "zz": ["m0"], "k2": ["m0"], "m0": []})
    assign_groups(g)
    assert len({n.group for n in g.nodes.values()}) == 1 and g.groups[0]["title"] == "qx"


def test_unrelated_neighbours_start_a_new_scene():
    g = graph({"a": ["b"], "b": [], "c": ["d"], "d": []})
    assign_groups(g)
    grp = group_of(g)
    assert grp["a"] == grp["b"] and grp["c"] == grp["d"] and grp["a"] != grp["c"]


def test_scenes_do_not_cross_files():
    g = graph({"a": ["b"], "b": []}, file_of=lambda k: f"{k}.rpy")
    assign_groups(g)
    assert g.groups == []


def test_long_runs_split_at_the_weakest_link(monkeypatch):
    monkeypatch.setattr(groups, "MAX_GROUP", 4)
    # Two tight scenes (a choice and its outcomes) joined by a single jump.
    g = graph({
        "s1": ["s1a", "s1b"], "s1a": ["s1end"], "s1b": ["s1end"], "s1end": ["s2"],
        "s2": ["s2a", "s2b"], "s2a": ["s2end"], "s2b": ["s2end"], "s2end": [],
    })
    assign_groups(g)
    assert [x["keys"] for x in g.groups] == [["s1", "s1a", "s1b", "s1end"], ["s2", "s2a", "s2b", "s2end"]]
