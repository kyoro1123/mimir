// Orders of the scenes (design doc §3.6), on the canvas and in the scenes panel.
// Only the story's own flow counts (not the edges learned while playing), so a
// game lists the same way every time.
//
//   story    top to bottom as it plays: a scene comes after everything that leads
//            to it (storyOrder); listed as an outline: the main line, each choice
//            followed by its branch until the branches meet again (outline)
//   names    scenes whose label names share a beginning, together; offered only
//            when the names follow the flow
//   script   the order the author wrote: file, then line

import type { StoryNode } from "../api";
import { push } from "./export";
import { FLOW_KINDS } from "./graph";

type Nodes = Record<string, StoryNode>;

export const ORDERS = ["story", "names", "script"] as const;
export type Order = (typeof ORDERS)[number];

/** One row of the outline: a scene, a choice heading, or a scene listed further up. */
export type OutlineRow =
  | { key: string; depth: number }
  | { choice: string | null; dead: boolean; depth: number }
  | { again: string; depth: number };

export function scriptOrder(nodes: Nodes): string[] {
  return Object.values(nodes)
    .sort(
      (a, b) =>
        (a.file ?? "￿").localeCompare(b.file ?? "￿", undefined, { numeric: true }) ||
        (a.line ?? 0) - (b.line ?? 0),
    )
    .map((n) => n.key);
}

/** One piece of the story: what a walk from `root` reaches that no earlier walk did. */
type Tree = { order: string[]; next: (k: string) => string[] };

/**
 * Walks the flow from `start`, then from every scene nothing leads to (scenes the
 * game reaches through code or data-driven screens), in script order. An edge back
 * to a scene still on the walk (a loop) is set aside, so each piece reads forward.
 * A piece's order is its reverse postorder, branches visited in script order: a
 * scene comes after every scene of the piece that leads to it.
 */
function trees(nodes: Nodes): Tree[] {
  const script = scriptOrder(nodes);
  const at = new Map(script.map((k, i) => [k, i]));
  const succ = new Map<string, string[]>();
  const hasPred = new Set<string>();
  for (const k of script) {
    const to = new Set<string>();
    for (const e of nodes[k].out) if (e.to && e.to !== k && nodes[e.to] && FLOW_KINDS.has(e.kind)) to.add(e.to);
    succ.set(k, [...to].sort((a, b) => at.get(a)! - at.get(b)!));
    for (const t of to) hasPred.add(t);
  }
  const starts = [
    ...script.filter((k) => nodes[k].root === "start"),
    ...script.filter((k) => !hasPred.has(k)),
    ...script,
  ];

  const state = new Map<string, "open" | "done">();
  const out: Tree[] = [];
  for (const root of starts) {
    if (state.has(root)) continue;
    const post: string[] = [];
    const back = new Set<string>();
    const stack: [string, string[]][] = [[root, [...succ.get(root)!]]];
    state.set(root, "open");
    while (stack.length) {
      const [k, todo] = stack[stack.length - 1];
      const t = todo.pop(); // last first: the reverse postorder then lists branches in script order
      if (t === undefined) {
        state.set(k, "done");
        post.push(k);
        stack.pop();
      } else if (!state.has(t)) {
        state.set(t, "open");
        stack.push([t, [...succ.get(t)!]]);
      } else if (state.get(t) === "open") back.add(`${k}\n${t}`);
    }
    const mine = new Set(post);
    out.push({
      order: post.reverse(),
      next: (k) => succ.get(k)!.filter((t) => mine.has(t) && !back.has(`${k}\n${t}`)),
    });
  }
  return out;
}

export function storyOrder(nodes: Nodes): string[] {
  return trees(nodes).flatMap((t) => t.order);
}

/**
 * Immediate dominators over `order`, a topological order whose first item is the
 * entry (Cooper, Harvey, Kennedy: one pass suffices on a graph without loops).
 */
function dominators(order: string[], preds: (k: string) => string[]): Map<string, string> {
  const at = new Map(order.map((k, i) => [k, i]));
  const idom = new Map([[order[0], order[0]]]);
  const meet = (a: string, b: string) => {
    while (a !== b) {
      while (at.get(a)! > at.get(b)!) a = idom.get(a)!;
      while (at.get(b)! > at.get(a)!) b = idom.get(b)!;
    }
    return a;
  };
  for (const k of order.slice(1)) {
    const p = preds(k).filter((x) => idom.has(x));
    if (p.length) idom.set(k, p.reduce(meet));
  }
  return idom;
}

const END = "\n end";

/** A piece's latest story: the scene with the longest way in. */
function deepest(order: string[], preds: Map<string, string[]>): string {
  const depth = new Map<string, number>();
  for (const k of order) depth.set(k, Math.max(-1, ...preds.get(k)!.map((p) => depth.get(p)!)) + 1);
  return order.reduce((a, b) => (depth.get(b)! >= depth.get(a)! ? b : a));
}

function predecessors({ order, next }: Tree): Map<string, string[]> {
  const preds = new Map<string, string[]>(order.map((k) => [k, []]));
  for (const k of order) for (const t of next(k)) preds.get(t)!.push(k);
  return preds;
}

/** The main line of each piece: the scenes every way to its latest story passes through. */
export function mainLine(nodes: Nodes): Set<string> {
  const line = new Set<string>();
  for (const t of trees(nodes)) {
    const preds = predecessors(t);
    const idom = dominators(t.order, (k) => preds.get(k)!);
    for (let k = deepest(t.order, preds); ; k = idom.get(k)!) {
      line.add(k);
      if (k === t.order[0]) break;
    }
  }
  return line;
}

/**
 * Each piece as a table of contents. Its main line runs to the deepest scene (the
 * one with the longest way in: the latest story there is). At a choice, each
 * branch is indented under it until the first scene every branch reaches again
 * (the choice's immediate postdominator), where the main line goes on. Branches
 * that never reach the deepest scene (bad endings, side stories) do not count
 * when looking for that meeting point; they are marked dead.
 */
export function outline(nodes: Nodes): OutlineRow[] {
  const rows: OutlineRow[] = [];
  const listed = new Set<string>();
  for (const tree of trees(nodes)) {
    const { order, next } = tree;
    const end = deepest(order, predecessors(tree));
    const live = new Set([end]);
    const post = [...order].reverse();
    for (const k of post) if (next(k).some((t) => live.has(t))) live.add(k);
    const meets = dominators([END, ...post.filter((k) => live.has(k))], (k) =>
      k === end ? [END] : next(k).filter((t) => live.has(t)),
    );

    const choiceText = (from: string, to: string) => {
      const edges = nodes[from].out.filter((e) => e.to === to && FLOW_KINDS.has(e.kind));
      const e = edges.find((x) => x.text) ?? edges.find((x) => x.cond);
      return e?.text ?? e?.cond ?? null;
    };
    const walk = (from: string, until: string | null, d: number) => {
      for (let k: string | null = from; k && k !== until; ) {
        if (listed.has(k)) return void rows.push({ again: k, depth: d });
        listed.add(k);
        rows.push({ key: k, depth: d });
        const to = next(k);
        if (to.length <= 1) {
          k = to[0] ?? null;
          continue;
        }
        const meet: string = live.has(k) ? meets.get(k)! : END;
        for (const t of to) {
          rows.push({ choice: choiceText(k, t), dead: live.has(k) && !live.has(t), depth: d });
          if (t !== meet) walk(t, meet === END ? until : meet, d + 1);
        }
        k = meet === END ? null : meet;
      }
    };
    walk(order[0], null, 0);
  }
  return rows;
}

const RE_VERSION = /^v\d+_?/i;
const RE_SPLIT = /[^\p{L}\p{N}]+|(?<=\p{L})(?=\p{N})|(?<=\p{N})(?=\p{L})/u;
/** A label's words: split at non-letters and between letters and digits, a leading version (`v02_`) dropped. */
export const nameWords = (label: string) => label.toLowerCase().replace(RE_VERSION, "").split(RE_SPLIT).filter(Boolean);

const NAMES_FOLLOW_FLOW = 0.6; // share of flow edges between scenes whose names start with the same word
const GROUP_MAX = 16; // as scene groups: a group is a scene, not a chapter

/**
 * Scenes grouped by name family: the shortest beginning of the name that no more
 * than 16 scenes share ("beach"; in a big game "events day 3 tyler"), so a scene
 * stays with the ones named after it. Groups and scenes in story order.
 * Null when the names say little about the story: fewer than 60% of the flow
 * edges join scenes whose names start alike (ECHOES 80%, Boundaries of Morality
 * 78%; Neon Sins 43%, Eternum 16%).
 */
export function nameGroups(nodes: Nodes): { title: string; keys: string[] }[] | null {
  const story = storyOrder(nodes);
  const words = new Map(story.map((k) => [k, nameWords(nodes[k].labels[0] ?? k)]));
  let all = 0;
  let same = 0;
  for (const k of story)
    for (const e of nodes[k].out)
      if (e.to && e.to !== k && nodes[e.to] && FLOW_KINDS.has(e.kind)) {
        all++;
        if (words.get(k)![0] === words.get(e.to)![0]) same++;
      }
  if (!all || same / all < NAMES_FOLLOW_FLOW) return null;

  const count = new Map<string, number>();
  for (const w of words.values())
    for (let i = 1; i <= w.length; i++) {
      const p = w.slice(0, i).join(" ");
      count.set(p, (count.get(p) ?? 0) + 1);
    }
  const groups = new Map<string, string[]>();
  for (const k of story) {
    const w = words.get(k)!;
    let i = 1;
    while (i < w.length && count.get(w.slice(0, i).join(" "))! > GROUP_MAX) i++;
    const title = w.slice(0, i).join(" ");
    push(groups, title, k);
  }
  return [...groups].map(([title, keys]) => ({ title, keys }));
}
