// Which in-node (flavor) choices matter later?
//
// A flavor choice does not change where the story goes *now*, but its effects
// (`$ love_kim += 1`) may be tested by a condition somewhere else. We index
// every variable read by a condition (if / elif / while / menu item conditions)
// and mark choice items whose effects assign such a variable, listing the nodes
// where it is checked. Node-level counters feed the card badges.

import type { Impact } from "../api";
import type { Export } from "./export";
import { RE_ASSIGN, type StoryGraph } from "./graph";

const RE_IDENT = /(?<![\p{L}\p{N}_.'"])([A-Za-z_][\p{L}\p{N}_]*(?:\.[A-Za-z_][\p{L}\p{N}_]*)*)/gu;
const RE_STORE_GETATTR = /getattr\(\s*store\s*,\s*['"]([\p{L}\p{N}_]+)['"]/gu;
export const NOT_VARS = new Set([
  // Python keywords
  "False", "None", "True", "and", "as", "assert", "async", "await", "break", "class", "continue", "def", "del",
  "elif", "else", "except", "finally", "for", "from", "global", "if", "import", "in", "is", "lambda", "nonlocal",
  "not", "or", "pass", "raise", "return", "try", "while", "with", "yield",
  // names that are not story variables
  "len", "renpy", "store", "persistent", "int", "str", "min", "max", "abs", "any", "all", "sum", "set", "list",
  "dict", "range", "_return",
]);
const MAX_PLACES = 6;

/** Variables a condition reads. Called names (functions) and keyword arguments
 * are not variables; `getattr(store, "x", ...)` reads `x`. */
export function condVars(cond: string | null | undefined): Set<string> {
  if (!cond || cond === "True") return new Set();
  const out = new Set([...cond.matchAll(RE_STORE_GETATTR)].map((m) => m[1]));
  // Drop string literals so 'kim' in "..." is not read as a variable.
  const code = cond.replace(/(['"]).*?\1/g, "");
  for (const m of code.matchAll(RE_IDENT)) {
    const name = m[1].startsWith("store.") ? m[1].slice(6) : m[1];
    const after = code.slice(m.index + m[0].length).trimStart();
    const calledOrKeyword = after.startsWith("(") || (after.startsWith("=") && !after.startsWith("=="));
    if (NOT_VARS.has(name.split(".")[0]) || calledOrKeyword) continue;
    out.add(name);
  }
  return out;
}

export function annotateImpact(g: StoryGraph, ex: Export): void {
  // variable -> node keys whose conditions read it
  const readers = new Map<string, string[]>();
  for (const [sid, st] of Object.entries(ex.stmts)) {
    const conds =
      st.t === "If" ? (st.entries ?? []).map((e) => e.cond)
      : st.t === "While" ? [st.cond]
      : st.t === "Menu" ? (st.items ?? []).map((i) => i.cond)
      : [];
    const key = g.stmtToNode.get(sid);
    if (!conds.length || key === undefined || !g.nodes.has(key)) continue;
    for (const c of conds) {
      for (const v of condVars(c)) {
        const keys = readers.get(v) ?? [];
        if (!keys.includes(key)) readers.set(v, [...keys, key]);
      }
    }
  }

  for (const node of g.nodes.values()) {
    node.choices = 0;
    node.keyChoices = 0;
    for (const beat of node.beats) {
      if (beat.type !== "choice" && beat.type !== "branch") continue;
      if (beat.type === "choice") node.choices += 1;
      for (const item of beat.items) {
        const places: Impact[] = [];
        for (const line of item.effects) {
          const m = RE_ASSIGN.exec(line);
          if (!m) continue;
          const v = m[1].startsWith("store.") ? m[1].slice(6) : m[1];
          for (const k of readers.get(v) ?? []) {
            if (k === node.key || places.some((p) => p.key === k)) continue;
            places.push({ key: k, title: g.nodes.get(k)!.title, var: v });
          }
        }
        if (places.length) {
          item.impacts = places.slice(0, MAX_PLACES);
          beat.key = true;
        }
      }
      if (beat.key) node.keyChoices += 1;
    }
  }
}
