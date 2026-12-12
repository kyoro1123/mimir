/// <reference types="node" />
// Parity with the Python Core it replaces: MIMIR_PARITY names a folder of
// <game>.export.json.gz with <game>.py.json, the Python graph of that export.
// Game exports stay on the machine: this only runs where they are.

import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "vitest";
import { parseExport } from "./export";
import { buildStory } from "./story";

const dir = process.env.MIMIR_PARITY;
const games = dir ? readdirSync(dir).filter((f) => f.endsWith(".py.json")).map((f) => f.slice(0, -8)) : [];

test.skipIf(!games.length).each(games)("same graph as Python: %s", async (game) => {
  const g = buildStory(await parseExport(readFileSync(join(dir!, `${game}.export.json.gz`))));
  const py = JSON.parse(readFileSync(join(dir!, `${game}.py.json`), "utf-8"));
  expect(Object.fromEntries([...g.stmtToNode].sort())).toEqual(py.stmt_to_node);
  expect(g.groups).toEqual(py.groups);
  expect([...g.nodes.keys()]).toEqual(py.nodes.map((n: { key: string }) => n.key));
  for (const [i, n] of [...g.nodes.values()].entries()) expect(n).toEqual(py.nodes[i]);
});
