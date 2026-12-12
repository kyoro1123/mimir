/// <reference types="node" />
// Game library and projects, on real files in a temp folder.

import { mkdtempSync, mkdirSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeAll, expect, test } from "vitest";

const tmp = mkdtempSync(join(tmpdir(), "mimir-"));
process.env.MIMIR_DATA = join(tmp, "data");

const { Library } = await import("./library");
const { Project } = await import("./project");

function fakeGame(name: string): string {
  const root = join(tmp, name);
  mkdirSync(join(root, "game"), { recursive: true });
  writeFileSync(join(root, "game", "script.rpy"), "label start:\n    return\n");
  for (const f of [`${name}-32.exe`, `${name}.exe`, `${name}.py`]) writeFileSync(join(root, f), "");
  return root;
}

beforeAll(() => {
  fakeGame("Alpha");
  fakeGame("Beta");
});

test("the game folder is found from its game/ subfolder", async () => {
  const lib = await Library.load();
  expect((await lib.add(join(tmp, "Alpha", "game"))).root).toBe(join(tmp, "Alpha"));
  await expect(lib.add(tmp)).rejects.toThrow("game/");
});

test("the launcher is the exe next to the py script", async () => {
  const p = await Project.open(join(tmp, "Alpha"));
  expect(await p.launchTarget()).toBe(join(tmp, "Alpha", "Alpha.exe")); // not Alpha-32.exe
});

test("the library persists, most recently opened first", async () => {
  const lib = await Library.load();
  await lib.add(join(tmp, "Beta"));
  await lib.opened(join(tmp, "Alpha"), "Alpha");
  await new Promise((r) => setTimeout(r, 5)); // opened later, not in the same millisecond
  await lib.opened(join(tmp, "Beta"), "Beta");
  const again = await Library.load();
  expect(again.games.map((g) => g.name)).toEqual(["Beta", "Alpha"]);
  expect(again.last).toBe(join(tmp, "Beta"));
  await again.remove(join(tmp, "Beta"));
  expect((await Library.load()).games.map((g) => g.name)).toEqual(["Alpha"]);
});

test("the agent installs and uninstalls cleanly", async () => {
  const p = await Project.open(join(tmp, "Alpha"));
  await p.installAgent();
  expect(existsSync(join(tmp, "Alpha", "game", "mimir_agent.py"))).toBe(true);
  writeFileSync(join(tmp, "Alpha", "game", "mimir_agent.json"), "{}");
  expect((await p.uninstallAgent()).sort()).toEqual(["mimir_agent.json", "mimir_agent.py", "zz_mimir.rpy"]);
  expect(existsSync(join(tmp, "Alpha", "game", "mimir_agent.py"))).toBe(false);
});

test("a learned edge is kept, but not one back along an existing edge", async () => {
  const p = await Project.open(join(tmp, "Alpha"));
  const node = (key: string, to: string[]) => ({
    key, title: key, labels: [], stmts: [], beats: [], root: null, lines: 1, loop: false, choices: 0, key_choices: 0,
    file: null, line: null, group: null, cover: null, media: [],
    out: to.map((t) => ({ to: t, kind: "jump" as const, text: null, cond: null })),
  });
  p.graph = { nodes: new Map([["a", node("a", ["b"])], ["b", node("b", [])], ["c", node("c", [])]]), stmtToNode: new Map(), groups: [] };
  expect(p.addEdge("b", "a", false)).toBe(false);
  expect(p.addEdge("a", "c", false)).toBe(true);
  expect(p.addEdge("a", "c", false)).toBe(false);
});
