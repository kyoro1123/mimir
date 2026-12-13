// What the two canvases (the whole map, Flow; around one scene, LocalFlow)
// share: how a picked scene or line lights up, the groups' hues, what a line
// says, and how lines and the canvas itself are set up.

import { useEffect, useMemo, useRef } from "react";
import { MarkerType, type Edge, type ReactFlowProps } from "@xyflow/react";
import type { OutEdge, Step, StoryNode } from "./api";
import { NodeCard } from "./NodeCard";
import { SceneFrame } from "./SceneFrame";
import { useStore, type Link } from "./store";
import { plain, truncate } from "./text";

/** Settings both canvases share: a map to read, not to edit. */
export const CANVAS = {
  nodeTypes: { card: NodeCard, scene: SceneFrame },
  nodesConnectable: false,
  nodesDraggable: false,
  zoomOnDoubleClick: false, // a double click jumps the game
  maxZoom: 2,
  proOptions: { hideAttribution: true },
  forceColorMode: "dark",
} satisfies Partial<ReactFlowProps>;

/** A line from one scene to another, drawn the same on both canvases. */
export function line(from: string, e: OutEdge, i: number): Edge {
  return {
    id: `${from}->${e.to}#${i}`,
    source: from,
    target: e.to!,
    type: "default",
    labelBgPadding: [8, 4],
    labelBgBorderRadius: 10,
    markerEnd: { type: MarkerType.ArrowClosed, width: 12, height: 12 },
  };
}

/**
 * What stays lit while something is picked: a connection and its two ends, or
 * a node, its neighbours and the connections between them. null: nothing picked.
 */
export function useHighlight(nodes: Record<string, StoryNode>, selected: string | null, edge: Link | null) {
  return useMemo(() => {
    if (edge) return { node: (k: string) => k === edge.from || k === edge.to, edge: (a: string, b: string) => a === edge.from && b === edge.to };
    if (!selected || !nodes[selected]) return null;
    const near = new Set([selected]);
    for (const n of Object.values(nodes))
      for (const e of n.out)
        if (e.to && nodes[e.to]) {
          if (n.key === selected) near.add(e.to);
          if (e.to === selected) near.add(n.key);
        }
    return { node: (k: string) => near.has(k), edge: (a: string, b: string) => a === selected || b === selected };
  }, [nodes, selected, edge]);
}

/**
 * Requests to bring a scene into view (search, the panel, the drawer, back and
 * forward, 「当前」), answered from now on: one made before the canvas was
 * there (switching views) is old news, not something to jump to.
 */
export function useFocusRequest(answer: (key: string) => void) {
  const tick = useStore((s) => s.focusTick);
  const key = useStore((s) => s.focusKey);
  const answered = useRef(tick);
  const answerRef = useRef(answer);
  answerRef.current = answer;
  useEffect(() => {
    if (tick === answered.current) return;
    answered.current = tick;
    if (key) answerRef.current(key);
  }, [tick, key]);
}

/** Scene groups take turns through these hues, like the branches of a mind map. */
export const HUES = [220, 160, 280, 30, 190, 340, 100, 250];

/** Each node's frame hue (the frames on the map: scene groups, or name families). */
export function useHues(): Map<string, number> {
  const groups = useStore((s) => s.groups);
  return useMemo(() => new Map(groups.flatMap((g, i) => g.keys.map((k) => [k, HUES[i % HUES.length]] as const))), [groups]);
}

/** A call to one of the game's own functions: its name says little, the rule is in its body. */
const GAME_CALL = /(?<![\w.])(?!(?:len|not|and|or|in|is)\b)[A-Za-z_]\w*\s*\(/;

/** What a line says: each step's words, the choice the player makes or a
 *  condition that reads plainly. Conditions behind the game's own functions,
 *  and else branches, say nothing worth the room. */
export function lineLabel(e: OutEdge, max: number): string | undefined {
  const steps: Step[] = e.steps?.length
    ? e.steps
    : e.kind === "condition"
      ? [{ kind: "condition", text: null, cond: e.text === "else" ? null : e.text }]
      : [{ kind: "choice", text: e.text, cond: null }];
  const words = steps.flatMap((s) =>
    s.kind === "condition" ? (s.cond && !GAME_CALL.test(s.cond) ? [s.cond] : []) : s.text ? [plain(s.text)] : [],
  );
  // Steps tell the first way; more ways to the same scene are left to the details.
  const more = e.text?.includes(" / ") ? " / …" : "";
  return words.length ? truncate(words.join(" → "), max - more.length) + more : undefined;
}
