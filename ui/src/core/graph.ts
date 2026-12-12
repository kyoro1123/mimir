// Branch-aware story graph (design doc §3).
//
// Pipeline:
//   1. Statement CFG from the raw export (calls resolved: single-site callees are
//      inlined, multi-site callees become "shared" subgraphs).
//   2. Classify every decision (Menu / If / While). A decision is *flavor* when
//      every path of every branch rejoins (or loops back to it) without passing
//      another story label; it is folded, with its branches, into one
//      super-statement shown inside the node. Otherwise it is *structural*.
//   3. One node per story label: a node owns what its label reaches before the
//      next story label. Edges leaving a node carry the in-node choice or
//      condition that leads to them.
//
// Later passes: simplify.ts (routers, empty roots), impact.ts (choices that
// matter later), groups.ts (scene groups).
//
// Sets and maps keep insertion order, so every traversal is deterministic: in
// statement order or breadth-first (reading) order.

import type { Beat, Media, OutEdge, SceneGroup, Step, StoryNode } from "../api";
import { cmp, has, minBy, splitLines, type Export, type Stmt } from "./export";

/** Edge kinds that are story flow; "shared" (a scene called from several places)
 * and "ref" (a label named in code) are annotations on top of it. "screen" is a
 * button of a called screen (a map, a custom menu) that jumps to a label. */
export const FLOW_KINDS = new Set(["seq", "jump", "choice", "condition", "call", "dynamic", "screen"]);
const SAY_TYPES = new Set(["Say", "TranslateSay"]);
// Convergence search depth (statements) and join candidates tried per decision.
const JOIN_HORIZON = 400;
const JOIN_CANDIDATES = 4;

/** Labels that are never part of the story graph. */
const TECHNICAL_LABELS = new Set([
  "splashscreen", "before_main_menu", "main_menu", "after_load", "after_warp", "quit", "after_quit",
]);

// \w as Python reads it: any letter or digit, not ASCII only.
const W = String.raw`[\p{L}\p{N}_]`;
const RE_PY_JUMP = new RegExp(String.raw`renpy\.jump\(\s*['"]([^'"]+)['"]`, "gu");
// `call screen NAME` waits for the player; `show screen` (HUDs, phone buttons) does not.
const RE_CALL_SCREEN = new RegExp(String.raw`^call\s+screen\s+(${W}+)`, "u");
const RE_PY_CALL_SCREEN = new RegExp(String.raw`renpy\.call_screen\(\s*['"](${W}+)['"]`, "gu");
const RE_STR = new RegExp(String.raw`['"]([A-Za-z_](?:${W}|\.)*)['"]`, "gu");
export const RE_ASSIGN = new RegExp(String.raw`^\s*(?:\$\s*)?([A-Za-z_](?:${W}|\.)*)\s*(\+=|-=|=)\s*(.+?)\s*$`, "u");
const RE_GALLERY = /^gallery__(?:\p{Nd}+_)?[^_].*?__(?:\p{Nd}+_)?(.+)$/u;

export function prettyTitle(label: string): string {
  const m = RE_GALLERY.exec(label);
  return (m ? m[1] : label).replaceAll("_", " ").trim();
}

/** A node while building: what the UI gets, plus its statements and beats. */
export type Node = StoryNode & { stmts: string[]; beats: Beat[] };

export type StoryGraph = {
  nodes: Map<string, Node>;
  stmtToNode: Map<string, string>;
  groups: SceneGroup[];
};

/** A statement-level edge while building; nodes carry plain objects. */
type Edge = { to: string; kind: string; text: string | null; cond: string | null };
const edge = (to: string, kind: string, text: string | null = null, cond: string | null = null): Edge => ({
  to, kind, text, cond,
});

/** (kind, joined text, last condition, steps): the branch decisions on the way from the node's start. */
type Ctx = { kind: string; text: string | null; cond: string | null; steps: Step[] } | null;

type Decision = {
  equal: boolean;
  branches: { edge: Edge; region: Set<string> }[];
  region: Set<string>;
  exits: string[];
};

export function isTechnicalLabel(name: string): boolean {
  const low = name.toLowerCase();
  return (
    name.startsWith("_") ||
    TECHNICAL_LABELS.has(name) ||
    low.startsWith("gallery") ||
    low.split("_").includes("test") ||
    low.endsWith("_test")
  );
}

/** Python's str() of an optional string, where the original formats it into text. */
const str = (s: string | null | undefined) => s ?? "None";

class Builder {
  stmts: Record<string, Stmt>;
  labels: Record<string, string>;
  images: NonNullable<Export["images"]>;
  /** Labels each screen's buttons jump to (Jump / Call / Start actions). */
  screenTargets = new Map<string, string[]>();
  dynamicExits = new Set<string>();
  sharedRefs = new Map<string, string[]>(); // call stmt -> callee label stmts
  stringRefs = new Map<string, string[]>(); // python stmt -> label stmts named in it
  labelName = new Map<string, string>();

  inlineCallee = new Map<string, string>();
  utilityCallees = new Set<string>();
  succ = new Map<string, Edge[]>();
  rootKind = new Map<string, "start" | "shared" | "orphan">();
  reachable = new Set<string>();
  pred = new Map<string, string[]>();
  decisions = new Map<string, Decision>();
  flavor = new Map<string, Decision>();
  absorbedBy = new Map<string, string>();
  fsucc = new Map<string, Edge[]>();
  heads: string[] = [];
  owner = new Map<string, string>();
  members = new Map<string, string[]>();
  ctx = new Map<string, Ctx>();

  constructor(ex: Export) {
    this.stmts = ex.stmts;
    this.labels = ex.labels;
    this.images = ex.images ?? {};
    for (const [name, acts] of Object.entries(ex.screens ?? {})) {
      this.screenTargets.set(name, acts.filter((t) => t.action !== "Replay").map((t) => t.target));
    }
    for (const [name, sid] of Object.entries(this.labels)) this.labelName.set(sid, name);
  }

  /** A story label: it starts a node. Technical labels and subroutines
   * called from a single place belong to whoever reaches them. */
  isBoundary(sid: string): boolean {
    const name = this.labelName.get(sid);
    return (
      name !== undefined && this.stmts[sid].t === "Label" && !isTechnicalLabel(name) && !this.inlineCallee.has(sid)
    );
  }

  // ------------------------------------------------------------------ 1. CFG

  labelStmt(name: string | null | undefined): string | null {
    if (name == null) return null;
    const sid = has(this.labels, name) ? this.labels[name] : null;
    return sid !== null && has(this.stmts, sid) ? sid : null;
  }

  buildCfg(): void {
    const stmts = this.stmts;
    const exists = (s: string | null | undefined): s is string => !!s && has(stmts, s);

    // Call sites per callee, and incoming jumps per label.
    const callSites = new Map<string, string[]>();
    const jumpedTo = new Set<string>();
    for (const [sid, s] of Object.entries(stmts)) {
      if (s.t === "Call" && !s.expr) {
        const callee = this.labelStmt(s.target);
        if (callee) push(callSites, callee, sid);
      } else if (s.t === "Jump" && !s.expr) {
        const callee = this.labelStmt(s.target);
        if (callee) jumpedTo.add(callee);
      }
    }
    // Fallthrough into a label also counts as a non-call entry.
    for (const s of Object.values(stmts)) {
      if (exists(s.n) && stmts[s.n].t === "Label" && s.t !== "Jump" && s.t !== "Return") jumpedTo.add(s.n);
    }

    for (const [callee, sites] of callSites) {
      if (sites.length === 1 && !jumpedTo.has(callee)) this.inlineCallee.set(callee, sites[0]);
    }
    // Multi-site callees without any dialogue are utilities (UI, thumbnails,
    // bookkeeping): calls to them are plain statements, not graph edges.
    for (const callee of callSites.keys()) {
      if (!this.inlineCallee.has(callee) && !this.hasDialogue(callee)) this.utilityCallees.add(callee);
    }

    for (const [sid, s] of Object.entries(stmts)) {
      const t = s.t;
      const n = exists(s.n) ? s.n : null;
      const edges: Edge[] = [];

      if (t === "Jump") {
        if (s.expr) {
          this.dynamicExits.add(sid); // target computed at run time: an open exit
        } else {
          const tgt = this.labelStmt(s.target);
          if (tgt) edges.push(edge(tgt, "jump"));
        }
      } else if (t === "Call") {
        const callee = s.expr ? null : this.labelStmt(s.target);
        if (callee && this.inlineCallee.get(callee) === sid) {
          edges.push(edge(callee, "call"));
        } else {
          if (callee && !this.utilityCallees.has(callee)) push(this.sharedRefs, sid, callee);
          if (n) edges.push(edge(n, "seq"));
        }
      } else if (t === "Return") {
        // filled in below for inlined callees
      } else if (t === "Menu") {
        for (const item of s.items ?? []) {
          if (exists(item.b)) edges.push(edge(item.b, "choice", item.text ?? null, item.cond ?? null));
        }
      } else if (t === "If") {
        let hasElse = false;
        for (const e of s.entries ?? []) {
          const cond = e.cond ?? null;
          if (cond === "True") hasElse = true;
          if (exists(e.b)) edges.push(edge(e.b, "condition", cond === "True" ? "else" : cond, cond));
        }
        if (!hasElse && n) edges.push(edge(n, "condition", "else", null));
      } else if (t === "While") {
        if (exists(s.b)) edges.push(edge(s.b, "condition", s.cond ?? null, s.cond ?? null));
        if (n) edges.push(edge(n, "condition", `not (${str(s.cond)})`, null));
      } else {
        let screens: string[] = [];
        if (t === "UserStatement") {
          const m = RE_CALL_SCREEN.exec(s.line ?? "");
          screens = m ? [m[1]] : [];
        } else if (t === "Python") {
          screens = [...(s.code ?? "").matchAll(RE_PY_CALL_SCREEN)].map((m) => m[1]);
        }
        for (const name of screens) {
          for (const target of this.screenTargets.get(name) ?? []) {
            const tgt = this.labelStmt(target);
            if (tgt && edges.every((e) => e.to !== tgt)) edges.push(edge(tgt, "screen", name));
          }
        }
        if (t === "Python") {
          const code = s.code ?? "";
          const jumped = new Set<string>();
          for (const m of code.matchAll(RE_PY_JUMP)) {
            const tgt = this.labelStmt(m[1]);
            if (tgt) {
              edges.push(edge(tgt, "jump"));
              jumped.add(tgt);
            }
          }
          // Other label names in string literals (timer_jump = "x",
          // scheduler("x"), ...): weak, dashed references.
          for (const m of code.matchAll(RE_STR)) {
            const tgt = this.labelStmt(m[1]);
            if (tgt && !jumped.has(tgt) && !this.stringRefs.get(sid)?.includes(tgt)) push(this.stringRefs, sid, tgt);
          }
        }
        if (n) edges.push(edge(n, "seq"));
      }
      this.succ.set(sid, edges);
    }

    // Returns of inlined callees go back to their single call site.
    for (const [callee, site] of this.inlineCallee) {
      const retTo = stmts[site].n;
      if (!exists(retTo)) continue;
      for (const r of this.reachableReturns(callee)) {
        const out = this.succ.get(r)!;
        if (!out.some((e) => e.to === retTo)) out.push(edge(retTo, "seq"));
      }
    }
  }

  /** Does the subroutine starting at this label say anything (raw flow)? */
  hasDialogue(labelSid: string): boolean {
    const seen = new Set([labelSid]);
    const q = [labelSid];
    for (let i = 0; i < q.length; i++) {
      const st = this.stmts[q[i]];
      if (SAY_TYPES.has(st.t) || st.t === "Menu") return true;
      let nxt: (string | null | undefined)[] = [];
      if (st.t === "Jump" && !st.expr) nxt = [this.labelStmt(st.target)];
      else if (st.t === "Menu") nxt = (st.items ?? []).map((i) => i.b);
      else if (st.t === "If") nxt = [...(st.entries ?? []).map((e) => e.b), st.n];
      else if (st.t === "While") nxt = [st.b, st.n];
      else if (st.t !== "Return") nxt = [st.n];
      for (const x of nxt) {
        if (x && has(this.stmts, x) && !seen.has(x)) {
          seen.add(x);
          q.push(x);
        }
      }
    }
    return false;
  }

  reachableReturns(start: string): string[] {
    const seen = new Set([start]);
    const q = [start];
    const rv: string[] = [];
    for (let i = 0; i < q.length; i++) {
      const s = q[i];
      const st = this.stmts[s];
      if (st.t === "Return") {
        rv.push(s);
        continue;
      }
      const out = this.succ.get(s) ?? [];
      for (const e of out) {
        if (e.kind === "call") continue; // nested subroutine returns belong to it
        if (!seen.has(e.to)) {
          seen.add(e.to);
          q.push(e.to);
        }
      }
      // Continue past a nested inline call at its return site.
      if (st.t === "Call" && out.some((e) => e.kind === "call")) {
        const n = st.n;
        if (n && has(this.stmts, n) && !seen.has(n)) {
          seen.add(n);
          q.push(n);
        }
      }
    }
    return rv;
  }

  // ------------------------------------------------------- reachability

  computeRoots(): void {
    const start = this.labelStmt("start");
    if (start) this.rootKind.set(start, "start");
    for (const callees of this.sharedRefs.values()) {
      for (const c of callees) if (!this.rootKind.has(c)) this.rootKind.set(c, "shared");
    }

    const reach = this.reach([...this.rootKind.keys()]);
    // Story labels nothing reaches statically (dynamic targets we could not
    // resolve, scenes entered from screens, ...) become extra roots.
    const labels = Object.entries(this.labels).sort((a, b) => cmp(a[0], b[0]) || cmp(a[1], b[1]));
    for (const [name, sid] of labels) {
      if (!reach.has(sid) && has(this.stmts, sid) && !isTechnicalLabel(name)) {
        if (!this.rootKind.has(sid)) this.rootKind.set(sid, "orphan");
        for (const s of this.reach([sid])) reach.add(s);
      }
    }
    this.reachable = reach;
  }

  /** Statements reachable from `starts`, in breadth-first order. */
  reach(starts: string[]): Set<string> {
    const seen = new Set(starts);
    const q = [...starts];
    for (let i = 0; i < q.length; i++) {
      const s = q[i];
      const next = [
        ...(this.succ.get(s) ?? []).map((e) => e.to),
        ...(this.sharedRefs.get(s) ?? []),
        ...(this.stringRefs.get(s) ?? []),
      ];
      for (const t of next) {
        if (!seen.has(t)) {
          seen.add(t);
          q.push(t);
        }
      }
    }
    return seen;
  }

  // --------------------------------------------------- 2. decisions

  /** BFS distances from `start` (up to JOIN_HORIZON steps), not going on
   * past `stop` (the decision, its lead-in and its home label). */
  boundedDist(start: string, stop: Set<string>): Map<string, number> {
    const dist = new Map([[start, 0]]);
    const q = [start];
    for (let i = 0; i < q.length; i++) {
      const s = q[i];
      const d = dist.get(s)!;
      if (stop.has(s) || d >= JOIN_HORIZON) continue;
      for (const e of this.succ.get(s) ?? []) {
        if (!dist.has(e.to)) {
          dist.set(e.to, d + 1);
          q.push(e.to);
        }
      }
    }
    return dist;
  }

  /** The decision plus the straight run leading into it (its label, a scene,
   * ...): loops that come back there have returned to the decision. */
  leadIn(origin: string): Set<string> {
    const out = new Set([origin]);
    let cur = origin;
    for (;;) {
      const ps = this.pred.get(cur) ?? [];
      if (ps.length !== 1 || (this.succ.get(ps[0]) ?? []).length !== 1 || out.has(ps[0])) return out;
      cur = ps[0];
      out.add(cur);
    }
  }

  /** Statements of a branch strictly before the join point, or null when some
   * path never gets there: it ends (return / end of game) or runs past
   * JOIN_HORIZON statements. Paths back to the decision are fine. In reading
   * (breadth-first) order. */
  region(start: string, join: string, stop: Set<string>): Set<string> | null {
    const region = new Set<string>();
    const seen = new Set([start]);
    const q = [start];
    for (let i = 0; i < q.length; i++) {
      const s = q[i];
      if (s === join || stop.has(s)) continue;
      region.add(s);
      if (region.size > JOIN_HORIZON) return null;
      const nxt = this.succ.get(s) ?? [];
      if (!nxt.length) return null;
      for (const e of nxt) {
        if (!seen.has(e.to)) {
          seen.add(e.to);
          q.push(e.to);
        }
      }
    }
    return region;
  }

  /** A decision is *flavor* iff every path of every branch reaches a common
   * statement (the join) without passing through another story label. Paths
   * back to the decision (retry and ask-everything loops) count as converging.
   * Flavor decisions are shown inside their node. */
  classifyDecisions(): void {
    for (const [a, edges] of this.succ) for (const e of edges) push(this.pred, e.to, a);

    // Home label of every statement: the story label it is read under.
    const home = new Map<string, string>();
    const bounds = [...this.reachable].filter((s) => this.rootKind.has(s) || this.isBoundary(s)).sort(cmp);
    for (const b of bounds) {
      const q = [b];
      for (let i = 0; i < q.length; i++) {
        const s = q[i];
        if (home.has(s)) continue;
        home.set(s, b);
        for (const e of this.succ.get(s) ?? []) {
          if (!home.has(e.to) && !this.isBoundary(e.to)) q.push(e.to);
        }
      }
    }

    for (const sid of this.reachable) {
      const out = this.succ.get(sid) ?? [];
      if (out.length < 2) continue;
      // Coming back to the decision, its lead-in or its own label is a loop
      // inside the node ("not enough affection, choose again").
      const stop = this.leadIn(sid);
      if (home.has(sid)) stop.add(home.get(sid)!);
      const dists = out.map((e) => this.boundedDist(e.to, stop));
      // Looping branches do not pin the join down; region() checks that each
      // of their paths does reach it or loops.
      let pinning = dists.filter((d) => ![...stop].some((s) => d.has(s)));
      if (!pinning.length) pinning = dists;
      const common = [...pinning[0].keys()].filter((c) => !stop.has(c) && pinning.every((d) => d.has(c)));
      // Prefer points every branch reaches; pure ask-loops reach nothing
      // outside themselves, so the rest are still tried after those.
      const key = (c: string) => [
        dists.filter((d) => !d.has(c)).length,
        Math.max(...pinning.map((d) => d.get(c)!)),
        pinning.reduce((sum, d) => sum + d.get(c)!, 0),
      ];
      const keys = new Map(common.map((c) => [c, key(c)]));
      const candidates = common.sort((a, b) => {
        const ka = keys.get(a)!, kb = keys.get(b)!;
        return ka[0] - kb[0] || ka[1] - kb[1] || ka[2] - kb[2] || cmp(a, b);
      });

      let join: string | null = null;
      let regions: Set<string>[] = out.map(() => new Set());
      for (const cand of candidates.slice(0, JOIN_CANDIDATES)) {
        const regs = out.map((e) => this.region(e.to, cand, stop));
        if (regs.some((r) => r === null)) continue;
        // A branch that goes through another story label is a real branch:
        // that label is a node of its own.
        if (regs.some((reg) => [...reg!].some((r) => this.isBoundary(r)))) break;
        join = cand;
        regions = regs as Set<string>[];
        break;
      }

      this.decisions.set(sid, {
        equal: join !== null,
        branches: out.map((e, i) => ({ edge: e, region: regions[i] })),
        region: new Set(regions.flatMap((r) => [...r])),
        exits: join !== null ? [join] : [],
      });
    }

    // Flavor = equal branch outcomes and no structural decision nested inside.
    for (const [sid, d] of this.decisions) {
      if (!d.equal) continue;
      if ([...d.region].some((r) => this.decisions.get(r)?.equal === false)) continue;
      this.flavor.set(sid, d);
    }

    // Each folded statement belongs to the outermost flavor decision.
    const bySize = [...this.flavor].sort((a, b) => b[1].region.size - a[1].region.size);
    for (const [sid, d] of bySize) {
      if (this.absorbedBy.has(sid)) continue;
      for (const r of d.region) if (!this.absorbedBy.has(r)) this.absorbedBy.set(r, sid);
    }
  }

  // ----------------------------------------------------- 3. segmentation

  /** Representative statement on the folded graph. */
  rep(sid: string): string {
    while (this.absorbedBy.has(sid)) sid = this.absorbedBy.get(sid)!;
    return sid;
  }

  buildFolded(): void {
    for (const sid of this.reachable) {
      if (this.absorbedBy.has(sid)) continue;
      const fl = this.flavor.get(sid);
      const edges = fl
        ? [...fl.exits].sort(cmp).map((x) => edge(this.rep(x), "seq"))
        : (this.succ.get(sid) ?? []).map((e) => edge(this.rep(e.to), e.kind, e.text, e.cond));
      // Drop self-loops created by folding and duplicate targets.
      const dedup = new Map<string, Edge>();
      for (const e of edges) {
        if (e.to === sid && fl) continue;
        const prev = dedup.get(e.to);
        if (prev) {
          if (e.text && prev.text && !prev.text.includes(e.text)) prev.text = prev.text + " / " + e.text;
          continue;
        }
        dedup.set(e.to, { ...e });
      }
      this.fsucc.set(sid, [...dedup.values()]);
    }

    // Every story label (and every root) starts a node; the node owns what its
    // label reaches before the next story label, in reading order.
    const heads = new Set([...this.fsucc.keys()].filter((sid) => this.rootKind.has(sid) || this.isBoundary(sid)));
    // Reading order: breadth-first from the roots (start first).
    const q = [...this.rootKind.keys()].filter((r) => this.fsucc.has(r));
    const rank = new Map(q.map((r, i) => [r, i]));
    for (let i = 0; i < q.length; i++) {
      for (const e of this.fsucc.get(q[i]) ?? []) {
        if (!rank.has(e.to)) {
          rank.set(e.to, rank.size);
          q.push(e.to);
        }
      }
    }
    const rankOf = (h: string) => rank.get(h) ?? rank.size;
    this.heads = [...heads].sort((a, b) => rankOf(a) - rankOf(b) || cmp(a, b));

    // Exit context: the in-node branch (choice text / condition) that leads to
    // a statement, so edges out of the node carry the player's choice.
    const indeg = new Map<string, number>();
    for (const edges of this.fsucc.values()) for (const e of edges) indeg.set(e.to, (indeg.get(e.to) ?? 0) + 1);
    for (const head of this.heads) {
      const order: string[] = [];
      const stack: [string, Ctx][] = [[head, null]];
      while (stack.length) {
        const [sid, ctx] = stack.pop()!;
        if (this.owner.has(sid)) continue;
        this.owner.set(sid, head);
        this.ctx.set(sid, ctx);
        order.push(sid);
        const out = this.fsucc.get(sid) ?? [];
        for (const e of [...out].reverse()) {
          if (heads.has(e.to) || this.owner.has(e.to)) continue;
          // Where in-node branches rejoin, no single choice led here.
          const nctx = (indeg.get(e.to) ?? 0) > 1 ? null : branchCtx(ctx, e, out.length);
          stack.push([e.to, nctx]);
        }
      }
      this.members.set(head, order);
    }
  }

  // -------------------------------------------------------- 4. content

  resolveVisual(st: Stmt): Media | null {
    const img = st.img;
    if (!img || img.expr) return null;
    const name = img.name;
    let r = has(this.images, name) ? this.images[name] : undefined;
    const words = name.split(/\s+/).filter(Boolean);
    if (r === undefined && words.length) {
      // Ren'Py picks the image with this tag and the fewest extra attributes.
      const [tag, ...attrs] = words;
      const matches = Object.keys(this.images)
        .map((k) => k.split(/\s+/).filter(Boolean))
        .filter((kp) => kp.length && kp[0] === tag && attrs.every((a) => kp.slice(1).includes(a)));
      r = matches.length ? this.images[minBy(matches, (kp) => kp.length).join(" ")] : undefined;
    }
    if (!r || !r.file) return null;
    return { name, kind: r.kind as Media["kind"], file: r.file, scene: st.t === "Scene" };
  }

  flavorBeat(sid: string): Extract<Beat, { items: unknown }> {
    const st = this.stmts[sid];
    const items = this.flavor.get(sid)!.branches.map(({ edge: e, region }) => {
      const effects: string[] = [];
      let lines = 0;
      for (const r of region) {
        const rs = this.stmts[r];
        if (rs.t === "Python") {
          for (const line of splitLines(rs.code ?? "")) {
            if (RE_ASSIGN.test(line) && !line.includes("renpy.")) effects.push(line.trim());
          }
        } else if (SAY_TYPES.has(rs.t)) {
          lines += 1;
        }
      }
      return { text: e.text, cond: e.cond, effects: effects.slice(0, 6), lines };
    });
    return { type: st.t === "Menu" ? "choice" : "branch", items };
  }

  buildNodes(): StoryGraph {
    const keyOf = new Map(this.heads.map((h) => [h, this.labelName.get(h) || h]));
    const nodes = new Map<string, Node>();

    for (const head of this.heads) {
      const members = this.members.get(head)!;
      const labels: string[] = [];
      const beats: Beat[] = [];
      const media: Media[] = [];
      const addMedia = (v: Media) => media.some((m) => m.file === v.file) || media.push(v);
      let lines = 0;
      for (const sid of members) {
        const st = this.stmts[sid];
        const t = st.t;
        if (t === "Label" && this.labelName.has(sid)) labels.push(this.labelName.get(sid)!);
        const fl = this.flavor.get(sid);
        if (fl) {
          const beat = this.flavorBeat(sid);
          beats.push(beat);
          lines += beat.items.reduce((sum, i) => sum + i.lines, 0);
          for (const r of fl.region) {
            const rs = this.stmts[r];
            if (rs.t === "Scene" || rs.t === "Show") {
              const v = this.resolveVisual(rs);
              if (v) addMedia(v);
            }
          }
        } else if (SAY_TYPES.has(t)) {
          beats.push({ type: "say", who: st.who ?? null, what: (st.what ?? null) as string });
          lines += 1;
        } else if (t === "Scene" || t === "Show") {
          const v = this.resolveVisual(st);
          if (v) {
            addMedia(v);
            beats.push({ type: "visual", ...v });
          }
        } else if (t === "Call" && this.sharedRefs.has(sid)) {
          for (const c of this.sharedRefs.get(sid)!) beats.push({ type: "call", label: this.labelName.get(c) ?? c });
        }
      }

      const key = keyOf.get(head)!;
      const hs = this.stmts[head];
      nodes.set(key, {
        key, title: prettyTitle(key), labels, stmts: members, beats, media, cover: media[0] ?? null,
        root: this.rootKind.get(head) ?? null, lines, loop: false, choices: 0, key_choices: 0,
        file: hs.f ?? null, line: hs.l ?? null, group: null, out: [],
      });
    }

    const nodeOf = (sid: string): string | null => {
      const h = keyOf.has(sid) ? sid : this.owner.get(this.rep(sid));
      return (h && keyOf.get(h)) || null;
    };

    // Edges: every flow step that leaves the node (or re-enters its label).
    for (const head of this.heads) {
      const n = nodes.get(keyOf.get(head)!)!;
      const out = new Map<string, OutEdge>();
      const folded = [...n.stmts];
      for (const sid of n.stmts) {
        const fl = this.flavor.get(sid);
        if (fl) folded.push(...fl.region);
      }
      for (const sid of n.stmts) {
        const fs = this.fsucc.get(sid) ?? [];
        for (const e of fs) {
          if (this.owner.get(e.to) === head && e.to !== head) continue; // internal
          const tgt = nodeOf(e.to);
          if (tgt === null) continue;
          if (tgt === n.key) {
            n.loop = true;
            continue;
          }
          const ctx = branchCtx(this.ctx.get(sid) ?? null, e, fs.length);
          const kind = ctx && !["dynamic", "call", "screen"].includes(e.kind) ? ctx.kind : e.kind;
          const [text, cond, steps] = ctx ? [ctx.text, ctx.cond, [...ctx.steps]] : [e.text, e.cond, []];
          const prev = out.get(tgt);
          if (prev) {
            if (text && prev.text && !prev.text.includes(text)) prev.text = prev.text + " / " + text;
            continue;
          }
          out.set(tgt, { to: tgt, kind: kind as OutEdge["kind"], text, cond, steps });
        }
        if (this.dynamicExits.has(sid) && !out.has("?" + sid)) {
          out.set("?" + sid, { to: null, kind: "dynamic", text: this.stmts[sid].target ?? null, cond: null });
        }
      }
      for (const sid of folded) {
        for (const [refs, kind] of [[this.sharedRefs, "shared"], [this.stringRefs, "ref"]] as const) {
          for (const c of refs.get(sid) ?? []) {
            const tgt = nodeOf(c);
            if (tgt && tgt !== n.key && !out.has(tgt)) out.set(tgt, { to: tgt, kind, text: null, cond: null });
          }
        }
      }
      n.out = [...out.values()];
    }

    // Covers: inherit the last visual of a single predecessor (one pass, in BFS order).
    const preds = new Map<string, string[]>();
    for (const n of nodes.values()) {
      for (const e of n.out) if (e.to && e.kind !== "ref" && e.kind !== "shared") push(preds, e.to, n.key);
    }
    for (const k of bfsKeys(nodes)) {
      const n = nodes.get(k)!;
      const ps = preds.get(k) ?? [];
      if (n.cover === null && ps.length === 1) {
        const p = nodes.get(ps[0])!;
        const from = p.media.length ? p.media[p.media.length - 1] : p.cover;
        if (from) n.cover = { ...from, inherited: true };
      }
    }

    // Statement -> node key (folded statements included).
    const stmtToNode = new Map<string, string>();
    for (const [sid, head] of this.owner) stmtToNode.set(sid, keyOf.get(head)!);
    for (const sid of this.absorbedBy.keys()) {
      const k = nodeOf(sid);
      if (k) stmtToNode.set(sid, k);
    }
    return { nodes, stmtToNode, groups: [] };
  }
}

/** The context one step further: `e` taken out of a statement with `fanout` exits. */
function branchCtx(ctx: Ctx, e: Edge, fanout: number): Ctx {
  if (fanout < 2 || !["choice", "condition", "screen"].includes(e.kind)) return ctx;
  const text = !ctx || !ctx.text ? e.text : `${ctx.text} → ${str(e.text)}`;
  // A step's `cond` is the expression that must hold (null: none, or an else
  // branch); `text` is what the player sees (choice, screen).
  let cond = e.cond !== "True" ? e.cond : null;
  if (e.kind === "condition" && cond === null && e.text !== null && e.text !== "else") {
    cond = e.text; // the fall-through past an `if`: "not (...)"
  }
  const step: Step = { kind: e.kind as Step["kind"], text: e.kind === "condition" ? null : e.text, cond };
  return { kind: e.kind, text, cond: e.cond, steps: [...(ctx?.steps ?? []), step] };
}

function bfsKeys(nodes: Map<string, Node>): string[] {
  const q = [...nodes.values()].filter((n) => n.root).map((n) => n.key);
  const seen = new Set(q);
  for (let i = 0; i < q.length; i++) {
    for (const e of nodes.get(q[i])!.out) {
      if (e.to && !seen.has(e.to)) {
        seen.add(e.to);
        q.push(e.to);
      }
    }
  }
  return [...q, ...[...nodes.keys()].filter((k) => !seen.has(k))];
}

function push<K, V>(m: Map<K, V[]>, k: K, v: V): void {
  const list = m.get(k);
  if (list) list.push(v);
  else m.set(k, [v]);
}

export function buildGraph(ex: Export): StoryGraph {
  const b = new Builder(ex);
  b.buildCfg();
  b.computeRoots();
  b.classifyDecisions();
  b.buildFolded();
  return b.buildNodes();
}
