// Scene groups: contiguous runs of related labels in a source file.

import { expect, test } from "vitest";
import type { Node, StoryGraph } from "./graph";
import { assignGroups } from "./groups";

/** Labels in `spec` order are written top to bottom in their file. */
function graph(spec: Record<string, string[]>, fileOf = (_k: string) => "script.rpy"): StoryGraph {
  const nodes = new Map<string, Node>(
    Object.entries(spec).map(([k, outs], i) => [
      k,
      {
        key: k, title: k.replaceAll("_", " "), labels: [k], stmts: [], beats: [], lines: 10, file: fileOf(k),
        line: i * 10, root: null, loop: false, choices: 0, key_choices: 0, group: null, cover: null, media: [],
        out: outs.map((t) => ({ to: t, kind: "jump" as const, text: null, cond: null })),
      },
    ]),
  );
  return { nodes, stmtToNode: new Map(), groups: [] };
}

const groupOf = (g: StoryGraph) => Object.fromEntries([...g.nodes].map(([k, n]) => [k, n.group]));

test("names play no part", () => {
  // A scene of meaningless names: a choice with three outcomes that rejoin.
  const g = graph({ qx: ["a7", "zz", "k2"], a7: ["m0"], zz: ["m0"], k2: ["m0"], m0: [] });
  assignGroups(g);
  expect(new Set([...g.nodes.values()].map((n) => n.group)).size).toBe(1);
  expect(g.groups[0].title).toBe("qx");
});

test("unrelated neighbours start a new scene", () => {
  const g = graph({ a: ["b"], b: [], c: ["d"], d: [] });
  assignGroups(g);
  const grp = groupOf(g);
  expect(grp.a).toBe(grp.b);
  expect(grp.c).toBe(grp.d);
  expect(grp.a).not.toBe(grp.c);
});

test("scenes do not cross files", () => {
  const g = graph({ a: ["b"], b: [] }, (k) => `${k}.rpy`);
  assignGroups(g);
  expect(g.groups).toEqual([]);
});

test("long runs split at the weakest link", () => {
  // Two tight scenes (a choice and its outcomes) joined by a single jump.
  const g = graph({
    s1: ["s1a", "s1b"], s1a: ["s1end"], s1b: ["s1end"], s1end: ["s2"],
    s2: ["s2a", "s2b"], s2a: ["s2end"], s2b: ["s2end"], s2end: [],
  });
  assignGroups(g, 4);
  expect(g.groups.map((x) => x.keys)).toEqual([
    ["s1", "s1a", "s1b", "s1end"],
    ["s2", "s2a", "s2b", "s2end"],
  ]);
});
