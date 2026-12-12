// Core aggregation rules on tiny synthetic exports.

import { expect, test } from "vitest";
import type { Export, Stmt } from "./export";
import { buildGraph } from "./graph";
import { condVars } from "./impact";
import { simplify } from "./simplify";

const at = { f: "game/t.rpy", l: 1 };
const say = (n: string, what = "..."): Stmt => ({ t: "TranslateSay", ...at, n, who: "a", what });
const label = (n: string): Stmt => ({ t: "Label", ...at, n });
const jump = (target: string): Stmt => ({ t: "Jump", ...at, n: null, target, expr: false });
const ret = (): Stmt => ({ t: "Return", ...at, n: null });
const menu = (items: [string, string][], n: string | null = null): Stmt => ({
  t: "Menu", ...at, n, items: items.map(([text, b]) => ({ text, cond: null, b })),
});
const iff = (entries: [string, string][], n: string | null = null): Stmt => ({
  t: "If", ...at, n, entries: entries.map(([cond, b]) => ({ cond, b })),
});

const exportOf = (stmts: Record<string, Stmt>, labels: string[]): Export => ({
  schema: 1, stmts, labels: Object.fromEntries(labels.map((l) => [l, l])), images: {},
});

function build(stmts: Record<string, Stmt>, labels: string[]) {
  const g = buildGraph(exportOf(stmts, labels));
  simplify(g);
  return g;
}

const keys = (g: ReturnType<typeof build>) => [...g.nodes.keys()];
const node = (g: ReturnType<typeof build>, k: string) => g.nodes.get(k)!;

test("one node per label", () => {
  const g = build(
    {
      start: label("s1"), s1: say("j1"), j1: jump("b"),
      b: label("s2"), s2: say("j2"), j2: jump("c"),
      c: label("s3"), s3: say("r"), r: ret(),
    },
    ["start", "b", "c"],
  );
  expect(keys(g)).toEqual(["start", "b", "c"]);
  expect(node(g, "start").out.map((e) => e.to)).toEqual(["b"]);
  expect(node(g, "b").lines).toBe(1);
});

test("a flavor menu is folded", () => {
  // Two inline replies that rejoin before any label: no branch in the graph.
  const g = build(
    {
      start: label("m"),
      m: menu([["Nice", "a1"], ["Cool", "b1"]], "after"),
      a1: say("after", "nice!"), b1: say("after", "cool!"),
      after: say("r", "moving on"), r: ret(),
    },
    ["start"],
  );
  expect(g.nodes.size).toBe(1);
  const choice = node(g, "start").beats.find((b) => b.type === "choice");
  expect(choice && "items" in choice && choice.items.map((i) => i.text)).toEqual(["Nice", "Cool"]);
});

test("a structural menu splits", () => {
  const g = build(
    {
      start: label("s0"), s0: say("m"),
      m: menu([["Beach", "jb"], ["Home", "jh"]]),
      jb: jump("beach"), jh: jump("home"),
      beach: label("sb"), sb: say("rb"), rb: ret(),
      home: label("sh"), sh: say("rh"), rh: ret(),
    },
    ["start", "beach", "home"],
  );
  expect(new Set(keys(g))).toEqual(new Set(["start", "beach", "home"]));
  expect(Object.fromEntries(node(g, "start").out.map((e) => [e.to, e.text]))).toEqual({ beach: "Beach", home: "Home" });
});

test("a branch that skips content but reaches the same label is flavor", () => {
  // Choice A adds a scene inline, choice B skips it; both then reach `next`:
  // the menu stays inside `start`, which simply continues to `next`.
  const g = build(
    {
      start: label("m"),
      m: menu([["Watch", "w1"], ["Skip", "js"]], "jn"),
      w1: say("jn", "watching"),
      js: jump("next"), jn: jump("next"),
      next: label("sn"), sn: say("r"), r: ret(),
    },
    ["start", "next"],
  );
  expect(keys(g)).toEqual(["start", "next"]);
  expect(node(g, "start").beats.map((b) => b.type)).toEqual(["choice"]);
  expect(node(g, "start").out).toEqual([{ to: "next", kind: "seq", text: null, cond: null, steps: [] }]);
});

test("statement-to-node covers folded statements", () => {
  const g = build(
    {
      start: label("m"),
      m: menu([["Nice", "a1"], ["Cool", "b1"]], "after"),
      a1: say("after"), b1: say("after"), after: say("r"), r: ret(),
    },
    ["start"],
  );
  expect(g.stmtToNode.get("a1")).toBe("start");
  expect(g.stmtToNode.get("after")).toBe("start");
});

test("a menu into labels is structural, with the choice text on its edges", () => {
  // Each choice jumps to a scene label of its own: those are nodes.
  const g = build(
    {
      start: label("m"),
      m: menu([["Amina", "ja"], ["Kim", "jk"]]),
      ja: jump("amina"), jk: jump("kim"),
      amina: label("sa"), sa: say("je", "amina"), kim: label("sk"), sk: say("je2", "kim"),
      je: jump("end"), je2: jump("end"),
      end: label("se"), se: say("r"), r: ret(),
    },
    ["start", "amina", "kim", "end"],
  );
  expect(new Set(keys(g))).toEqual(new Set(["start", "amina", "kim", "end"]));
  expect(Object.fromEntries(node(g, "start").out.map((e) => [e.to, e.text]))).toEqual({ amina: "Amina", kim: "Kim" });
});

test("a retry loop back to the menu is flavor", () => {
  // "Not enough affection - choose again" jumps back to the menu label.
  const g = build(
    {
      start: label("s0"), s0: say("pick"),
      pick: label("m"),
      m: menu([["Amina", "if"], ["Rock", "rock"]], "end"),
      if: iff([["bond >= 6", "yes"], ["True", "no"]], "end"),
      yes: say("end", "deal"), no: say("back", "hell no"), back: jump("pick"),
      rock: say("end", "rock"),
      end: label("se"), se: say("r"), r: ret(),
    },
    ["start", "pick", "end"],
  );
  expect(keys(g)).toEqual(["start", "pick", "end"]);
  expect(node(g, "pick").beats.map((b) => b.type)).toEqual(["choice"]);
  expect(node(g, "pick").out.map((e) => e.to)).toEqual(["end"]);
});

test("an ask-everything loop is flavor", () => {
  const g = build(
    {
      start: label("ask"),
      ask: menu([["Who?", "q1"], ["Why?", "q2"], ["Done.", "done"]]),
      q1: say("b1", "someone"), b1: jump("start"),
      q2: say("b2", "because"), b2: jump("start"),
      done: say("r", "bye"), r: ret(),
    },
    ["start"],
  );
  expect(keys(g)).toEqual(["start"]);
  expect(node(g, "start").lines).toBe(3);
});

test("exit edges carry the in-node choice", () => {
  // A menu inside the label: one choice continues, one leaves for `secret`.
  const g = build(
    {
      start: label("m"),
      m: menu([["Stay", "s1"], ["Follow her", "f1"]], "after"),
      s1: say("after", "staying"), f1: say("jf", "following"), jf: jump("secret"),
      after: say("r"), r: ret(),
      secret: label("ss"), ss: say("rs"), rs: ret(),
    },
    ["start", "secret"],
  );
  expect(node(g, "start").out).toEqual([
    {
      to: "secret", kind: "choice", text: "Follow her", cond: null,
      steps: [{ kind: "choice", text: "Follow her", cond: null }],
    },
  ]);
});

test("long label routes that merge later stay branches", () => {
  const longA: Record<string, Stmt> = {};
  for (let i = 0; i < 90; i++) longA[`a${i}`] = say(`a${i + 1}`);
  longA.a90 = jump("end");
  const g = build(
    {
      start: label("m"),
      m: menu([["Route A", "ja"], ["Route B", "jb"]]),
      ja: jump("route_a"), jb: jump("route_b"),
      route_a: label("a0"), ...longA,
      route_b: label("sb"), sb: say("jbe"), jbe: jump("end"),
      end: label("se"), se: say("r"), r: ret(),
    },
    ["start", "route_a", "route_b", "end"],
  );
  for (const k of ["start", "route_a", "route_b", "end"]) expect(g.nodes.has(k)).toBe(true);
});

test("an init statement inside the story is a step", () => {
  // `default x = 0` between two lines: the agent exports it as a pass-through step.
  const g = build(
    {
      start: label("s1"), s1: say("d"),
      d: { t: "Default", ...at, n: "next" },
      next: label("s2"), s2: say("r"), r: ret(),
    },
    ["start", "next"],
  );
  expect(node(g, "start").out.map((e) => e.to)).toEqual(["next"]);
  expect(node(g, "next").root).toBeNull(); // reached, not an orphan
});

test("called screen buttons are branches", () => {
  // A map: `call screen town` whose buttons jump to two places.
  const ex = exportOf(
    {
      start: label("cs"),
      cs: { t: "UserStatement", ...at, n: null, line: "call screen town with dissolve" },
      shop: label("s1"), s1: say("r1"), r1: ret(),
      park: label("s2"), s2: say("r2"), r2: ret(),
    },
    ["start", "shop", "park"],
  );
  ex.screens = {
    town: [{ action: "Jump", target: "shop" }, { action: "Jump", target: "park" }],
    hud: [{ action: "Jump", target: "park" }],
  };
  const g = buildGraph(ex);
  simplify(g);
  const exits = node(g, "start").out.map((e) => `${e.to} ${e.kind}`);
  expect(new Set(exits)).toEqual(new Set(["shop screen", "park screen"]));
  expect(node(g, "shop").root).toBeNull();
  expect(node(g, "park").root).toBeNull();
});

test("condition variables", () => {
  expect(condVars("kim.love >= 5 and not store.broke and name == 'kim'")).toEqual(
    new Set(["kim.love", "broke", "name"]),
  );
  expect(condVars('callable(f) and int(getattr(store, "quest", 0)) == 4 and g(x, left=True)')).toEqual(
    new Set(["f", "quest", "x"]),
  );
});

test("exit edges list their branch steps", () => {
  const g = build(
    {
      start: label("m"),
      m: menu([["Kiss", "if"], ["Leave", "jl"]]),
      if: iff([["kim_love >= 5", "jk"], ["True", "jl2"]]),
      jk: jump("kiss"), jl: jump("leave"), jl2: jump("leave"),
      kiss: label("s1"), s1: say("r1"), r1: ret(),
      leave: label("s2"), s2: say("r2"), r2: ret(),
    },
    ["start", "kiss", "leave"],
  );
  const kiss = node(g, "start").out.find((e) => e.to === "kiss")!;
  expect(kiss.steps!.map((s) => [s.kind, s.text, s.cond])).toEqual([
    ["choice", "Kiss", null],
    ["condition", null, "kim_love >= 5"],
  ]);
});

test("a label called constructor is a label like any other", () => {
  const g = build(
    { start: label("s1"), s1: say("j"), j: jump("constructor"), constructor: label("s2"), s2: say("r"), r: ret() },
    ["start", "constructor"],
  );
  expect(keys(g)).toEqual(["start", "constructor"]);
});
