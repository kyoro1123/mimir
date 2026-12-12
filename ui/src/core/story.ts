// Export -> story graph: build, simplify, mark choices that matter, group scenes.

import type { Export } from "./export";
import { buildGraph, type StoryGraph } from "./graph";
import { assignGroups } from "./groups";
import { annotateImpact } from "./impact";
import { simplify } from "./simplify";

export function buildStory(ex: Export): StoryGraph {
  const g = buildGraph(ex);
  simplify(g);
  annotateImpact(g, ex);
  assignGroups(g);
  return g;
}
