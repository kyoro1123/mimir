// Scene groups: keep the labels of one scene together on the flowchart.
//
// Label names follow no convention, but the script itself has an order: authors
// write a scene top to bottom in one file, and Ren'Py records where every label
// is. A scene is therefore a contiguous run of labels in a source file that are
// related in the flow:
//
//   1. sort each file's labels by line;
//   2. cut between two neighbours that share no flow (structural similarity
//      below MIN_LINK);
//   3. split runs longer than MAX_GROUP at their weakest link.
//
// Structural similarity (SCAN) is the cosine of closed flow neighbourhoods:
// high for linked labels with shared context and for parallel outcomes of one
// choice (same parent, same follow-up), low for labels that only meet at a busy
// hub.

import { push } from "./export";
import { FLOW_KINDS, type StoryGraph } from "./graph";

const MIN_LINK = 0.15; // neighbours less similar than this start a new scene
const MAX_GROUP = 16; // labels per group: a scene, not a chapter

function neighbours(g: StoryGraph): Map<string, Set<string>> {
  const nbr = new Map<string, Set<string>>();
  const link = (a: string, b: string) => nbr.set(a, (nbr.get(a) ?? new Set()).add(b));
  for (const [k, node] of g.nodes) {
    for (const e of node.out) {
      if (e.to && g.nodes.has(e.to) && e.to !== k && (FLOW_KINDS.has(e.kind) || e.kind === "shared")) {
        link(k, e.to);
        link(e.to, k);
      }
    }
  }
  return nbr;
}

/** Cut a run (links[i] joins run[i] and run[i+1]) at its weakest links until
 * every piece fits in maxGroup. */
function split(run: string[], links: number[], maxGroup: number): string[][] {
  if (run.length <= maxGroup) return [run];
  // Weakest link; among equals the one nearest the middle, for balanced pieces.
  const badness = (i: number) => [links[i], Math.abs(2 * i + 2 - run.length)];
  let cut = 0;
  for (let i = 1; i < links.length; i++) {
    const [a, b] = badness(i), [c, d] = badness(cut);
    if (a < c || (a === c && b < d)) cut = i;
  }
  return [
    ...split(run.slice(0, cut + 1), links.slice(0, cut), maxGroup),
    ...split(run.slice(cut + 1), links.slice(cut + 1), maxGroup),
  ];
}

export function scenes(g: StoryGraph, maxGroup = MAX_GROUP): string[][] {
  const nbr = neighbours(g);
  const link = (a: string, b: string) => {
    const na = new Set(nbr.get(a)).add(a);
    const nb = new Set(nbr.get(b)).add(b);
    return [...na].filter((x) => nb.has(x)).length / Math.sqrt(na.size * nb.size);
  };

  const byFile = new Map<string, string[]>();
  for (const [k, n] of g.nodes) {
    if (n.file != null && n.line != null) push(byFile, n.file, k);
  }

  const out: string[][] = [];
  for (const keys of byFile.values()) {
    keys.sort((a, b) => g.nodes.get(a)!.line! - g.nodes.get(b)!.line!);
    let run = [keys[0]];
    let links: number[] = [];
    for (let i = 1; i < keys.length; i++) {
      const s = link(keys[i - 1], keys[i]);
      if (s < MIN_LINK) {
        out.push(...split(run, links, maxGroup));
        run = [];
        links = [];
      } else {
        links.push(s);
      }
      run.push(keys[i]);
    }
    out.push(...split(run, links, maxGroup));
  }
  return out.filter((r) => r.length > 1);
}

/** Set node.group and g.groups; a group is titled by its first label. */
export function assignGroups(g: StoryGraph, maxGroup = MAX_GROUP): void {
  const order = new Map([...g.nodes.keys()].map((k, i) => [k, i])); // reading order
  const first = (r: string[]) => Math.min(...r.map((k) => order.get(k)!));
  g.groups = scenes(g, maxGroup)
    .sort((a, b) => first(a) - first(b))
    .map((keys, i) => {
      for (const k of keys) g.nodes.get(k)!.group = `g${i}`;
      return { id: `g${i}`, title: g.nodes.get(keys[0])!.title, keys };
    });
}
