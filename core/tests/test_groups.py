"""Scene grouping: names, flow and local labels; graceful without names."""

from mimir_core.graph import Node, StoryGraph
from mimir_core.groups import assign_groups, tokens


def graph(spec: dict[str, list[str]], files: dict[str, str] | None = None) -> StoryGraph:
    nodes = {
        k: Node(key=k, title=k, labels=[k], stmts=[], lines=10, file=(files or {}).get(k),
                out=[{"to": t, "kind": "jump", "text": None, "cond": None} for t in outs])
        for k, outs in spec.items()
    }
    return StoryGraph(nodes=nodes, stmt_to_node={}, roots=[], stats={})


def groups_of(g: StoryGraph) -> set[frozenset[str]]:
    return {frozenset(x["keys"]) for x in g.groups}


def test_tokens_keep_version_tags_and_split_words():
    assert tokens("v02_range_civ") == ["v02", "range", "civ"]
    assert tokens("day1_morning") == ["day", "1", "morning"]
    assert tokens("chapter_1.morning") == ["chapter", "1", "morning"]
    assert tokens("kimHouse") == ["kim", "house"]


def test_outcomes_of_one_scene_group_together():
    g = graph({
        "intro": ["range"],
        "range": ["range_win", "range_loss", "range_draw"],
        "range_win": ["dinner"], "range_loss": ["dinner"], "range_draw": ["dinner"],
        "dinner": ["dinner_kim", "dinner_liv"], "dinner_kim": [], "dinner_liv": [],
    })
    assign_groups(g)
    group = {k: n.group for k, n in g.nodes.items()}
    assert group["range"] and len({group[k] for k in ("range", "range_win", "range_loss", "range_draw")}) == 1
    assert group["dinner"] and group["dinner"] == group["dinner_kim"] == group["dinner_liv"]
    assert group["dinner"] != group["range"]


def test_group_title_is_common_prefix():
    g = graph({"v02_calls_mars_a": ["v02_calls_mars_b"], "v02_calls_mars_b": [], "other": []})
    assign_groups(g)
    assert [x["title"] for x in g.groups] == ["v02 calls mars"]


def test_local_labels_join_their_parent():
    g = graph({"day_1": [], "day_1.morning": [], "day_1.night": [], "zebra": []})
    assign_groups(g)
    assert frozenset({"day_1", "day_1.morning", "day_1.night"}) in groups_of(g)


def test_meaningless_names_fall_back_to_flow():
    # Cryptic names share nothing; the weights move to flow.
    g = graph({"qx": ["jw"], "jw": ["pz"], "pz": [], "aa1": ["bb2"], "bb2": []})
    stats = assign_groups(g)
    assert stats["weights"]["name"] == 0
    assert g.nodes["qx"].group == g.nodes["jw"].group


def test_unrelated_labels_stay_apart():
    g = graph({"beach": [], "office": [], "spaceship": []})
    assign_groups(g)
    assert g.groups == []
