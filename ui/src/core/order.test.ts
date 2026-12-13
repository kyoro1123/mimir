import { expect, test } from "vitest";
import type { OutEdge, StoryNode } from "../api";
import { mainLine, nameGroups, nameWords, outline, storyOrder, type OutlineRow } from "./order";

/** Labels in `spec` order are written top to bottom in one file; `to: "text"` is a choice. */
function nodes(spec: Record<string, (string | [string, string])[]>, start = Object.keys(spec)[0]) {
  return Object.fromEntries(
    Object.entries(spec).map(([k, outs], i): [string, StoryNode] => [
      k,
      {
        key: k, title: k, labels: [k], root: k === start ? "start" : null, lines: 1, loop: false, choices: 0,
        keyChoices: 0, file: "script.rpy", line: i * 10, group: null, cover: null, media: [],
        out: outs.map((o): OutEdge => {
          const [to, text] = typeof o === "string" ? [o, null] : o;
          return { to, kind: text ? "choice" : "jump", text, cond: null };
        }),
      },
    ]),
  );
}

const show = (rows: OutlineRow[]) =>
  rows.map((r) =>
    "key" in r ? `${"  ".repeat(r.depth)}${r.key}`
    : "choice" in r ? `${"  ".repeat(r.depth)}? ${r.choice}${r.dead ? " (dead)" : ""}`
    : `${"  ".repeat(r.depth)}^ ${r.again}`,
  );

// The author wrote the meeting point before one of the branches.
const choice = nodes({
  start: [["a", "Go left"], ["b", "Go right"]],
  meet: ["after"],
  a: ["meet"],
  after: [],
  b: ["meet"],
});

test("story order: a scene comes after everything that leads to it, branches in script order", () => {
  expect(storyOrder(choice)).toEqual(["start", "a", "b", "meet", "after"]);
});

test("outline: each branch indented under its choice until they meet", () => {
  expect(show(outline(choice))).toEqual(["start", "? Go left", "  a", "? Go right", "  b", "meet", "after"]);
});

test("outline: a bad ending neither stops the main line nor hides where branches meet", () => {
  const g = nodes({
    start: [["push", "Push"], ["calm", "Calm down"]],
    push: [["bad", "Again"], ["truth", "Stop"]],
    bad: [],
    truth: ["deal"],
    calm: ["deal"],
    deal: ["later"],
    later: [],
  });
  expect(show(outline(g))).toEqual([
    "start",
    "? Push",
    "  push",
    "  ? Again (dead)",
    "    bad",
    "  ? Stop",
    "  truth",
    "? Calm down",
    "  calm",
    "deal",
    "later",
  ]);
});

test("main line: the scenes every way to the latest story passes through", () => {
  expect([...mainLine(choice)].sort()).toEqual(["after", "meet", "start"]);
});

test("loops back to a hub are set aside; a choice that leads straight to the meeting point is empty", () => {
  const g = nodes({ start: ["hub"], hub: [["a", "A"], ["b", "B"]], a: ["hub"], b: ["hub", "a"] });
  expect(storyOrder(g)).toEqual(["start", "hub", "b", "a"]);
  expect(show(outline(g))).toEqual(["start", "hub", "? A", "? B", "  b", "a"]);
});

test("a scene reached again inside a dead branch is listed once, then pointed to", () => {
  const g = nodes({ start: [["x", "X"], ["y", "Y"]], x: ["z"], y: ["z", "w"], z: [], w: [] }, "start");
  // The main line runs to w: X never gets there; z, already listed under it, is pointed to from y.
  expect(show(outline(g))).toEqual(["start", "? X (dead)", "  x", "  z", "? Y", "y", "? null (dead)", "  ^ z", "? null", "w"]);
});

test("pieces nothing leads to (reached through code) follow, in script order", () => {
  const g = nodes({ start: ["x"], x: [], free2: ["free2b"], free1: [], free2b: [] });
  expect(storyOrder(g)).toEqual(["start", "x", "free2", "free2b", "free1"]);
});

test("names: words split at separators and digits, a version prefix dropped", () => {
  expect(nameWords("v02_range_clean_win")).toEqual(["range", "clean", "win"]);
  expect(nameWords("events_day3_tyler_4")).toEqual(["events", "day", "3", "tyler", "4"]);
});

test("names: grouped by family, a scene with the ones named after it, only when names follow the flow", () => {
  const g = nodes({
    beach: ["beach_kim"],
    beach_kim: ["beach_kim_ask"],
    beach_kim_ask: ["bridge"],
    bridge: ["bridge_v"],
    bridge_v: ["beach_end"],
    beach_end: [],
  });
  expect(nameGroups(g)).toEqual([
    { title: "beach", keys: ["beach", "beach_kim", "beach_kim_ask", "beach_end"] },
    { title: "bridge", keys: ["bridge", "bridge_v"] },
  ]);
  expect(nameGroups(nodes({ posbrock: ["crime1baek"], crime1baek: ["nokick"], nokick: [] }))).toBeNull();
});

test("names: a family over 16 scenes splits by its next word", () => {
  const spec: Record<string, string[]> = {};
  const keys = [...Array(10)].flatMap((_, i) => [`events_a_${i}`, `events_b_${i}`]);
  keys.forEach((k, i) => (spec[k] = keys[i + 1] ? [keys[i + 1]] : []));
  expect(nameGroups(nodes(spec))!.map((x) => [x.title, x.keys.length])).toEqual([["events a", 10], ["events b", 10]]);
});
