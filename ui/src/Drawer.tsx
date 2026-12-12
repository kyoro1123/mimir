// Node details, kept to what a player exploring the story needs: getting
// there; where the scene leads, each way told in the author's words (the
// choices to pick) with whether it is open now, and the conditions behind it
// folded away; then the content. Values are changed in the variables panel.

import { useEffect, useMemo, useState } from "react";
import { api, type Beat, type NodeDetail, type OutEdge, type Step } from "./api";
import { ChevronDown, ChevronRight, Play, Star, X } from "lucide-react";
import { Code } from "./Code";
import { FLOW_KINDS } from "./layout";
import { useStore } from "./store";
import { Thumb } from "./Thumb";

type MenuBeat = Extract<Beat, { items: unknown }>;

function stepsOf(e: OutEdge): Step[] {
  if (e.steps?.length) return e.steps;
  return e.cond ? [{ kind: "condition", text: null, cond: e.cond }] : [];
}

type State = "open" | "blocked" | "unknown";

/** Can this way be taken right now? A locked menu choice is open while the unlock helper is on. */
function wayState(e: OutEdge, evals: Record<string, boolean | null>, unlock: boolean): State {
  const steps = stepsOf(e);
  const r = steps.flatMap((s) => (s.cond ? [evals[s.cond]] : []));
  if (r.some((v) => v === false)) return unlock && steps.some((s) => s.kind === "choice" && s.cond) ? "open" : "blocked";
  return r.every((v) => v === true) ? "open" : "unknown";
}

/** The conditions on a way, folded: the author's code is there to look into, not to read first. */
function Conditions({ conds }: { conds: string[] }) {
  const evals = useStore((s) => s.evals);
  const [open, setOpen] = useState(false);
  if (!conds.length) return null;
  const Chevron = open ? ChevronDown : ChevronRight;
  return (
    <div className="conds">
      <button className="fold" onClick={() => setOpen((o) => !o)}>
        {conds.length} 个条件
        <Chevron size={12} />
      </button>
      {open &&
        conds.map((c, i) => (
          <div key={i} className="cond-line">
            <span className={`check ${evals[c] === true ? "ok" : evals[c] === false ? "no" : ""}`} />
            <Code text={c} />
          </div>
        ))}
    </div>
  );
}

/** One way to a scene, in the author's words: the choices a player makes on it. */
function Way({ e, state }: { e: OutEdge; state: State }) {
  const steps = stepsOf(e);
  const conds = steps.flatMap((s) => (s.cond ? [s.cond] : []));
  const unlock = useStore((s) => s.status.unlock);
  const setUnlock = useStore((s) => s.setUnlock);
  const picks = steps.filter((s) => s.kind !== "condition" && s.text);
  const unlockable = state === "blocked" && !unlock && steps.some((s) => s.kind === "choice" && s.cond);
  if (!picks.length && !conds.length && e.kind !== "learned") return null;
  return (
    <div className="way">
      {picks.length > 0 && (
        <span className="way-how">{picks.map((s) => (s.kind === "screen" ? `「${s.text}」界面` : `「${s.text}」`)).join(" → ")}</span>
      )}
      {e.kind === "learned" && <span className="muted">玩到过</span>}
      {unlockable && (
        <button className="link" onClick={() => setUnlock(true)}>
          解锁
        </button>
      )}
      <Conditions conds={conds} />
    </div>
  );
}

/** A scene this one leads to, with every way there. A click lights the connection up on the canvas. */
function Destination({ from, to, ways, states }: { from: string; to: string; ways: OutEdge[]; states: State[] }) {
  const nodes = useStore((s) => s.nodes);
  const open = useStore((s) => s.open);
  const lit = useStore((s) => s.edge?.from === from && s.edge.to === to);
  const selectEdge = useStore((s) => s.selectEdge);
  return (
    <div
      className={`dest pickable ${lit ? "lit" : ""}`}
      onClick={(e) => {
        // Buttons and variables inside keep their own clicks.
        if (!(e.target as HTMLElement).closest("button, .var-token")) selectEdge(lit ? null : { from, to });
      }}
    >
      <button className="dest-target" onClick={() => open(to)}>
        {nodes[to].title}
      </button>
      {ways.map((e, i) => (
        <Way key={i} e={e} state={states[i]} />
      ))}
    </div>
  );
}

/** `jump expression ...`: where it points now, read from the running game. */
function DynamicRoute({ expr, byLabel }: { expr: string; byLabel: Record<string, string> }) {
  const value = useStore((s) => s.varValues[expr]);
  const nodes = useStore((s) => s.nodes);
  const open = useStore((s) => s.open);
  const label = value && /^['"](.+)['"]$/.exec(value.repr)?.[1];
  const key = label ? byLabel[label] : undefined;
  return (
    <div className="dest">
      {key ? (
        <button className="dest-target" onClick={() => open(key)}>
          {nodes[key].title}
        </button>
      ) : (
        <div className="dest-target muted">由游戏决定</div>
      )}
      <div className="way muted">
        <Code text={expr} />
      </div>
    </div>
  );
}

/** A menu in this scene whose choices do not change where it goes. */
function Choices({ beat }: { beat: MenuBeat }) {
  const open = useStore((s) => s.open);
  return (
    <div className="dest">
      {beat.items.map((it, i) => (
        <div key={i} className="choice-row">
          <span className="choice-text">「{it.text ?? "默认"}」</span>
          {it.lines > 0 && <span className="muted"> {it.lines} 句</span>}
          {it.impacts?.map((p) => (
            <button key={p.key} className="impact" onClick={() => open(p.key)} title={p.var}>
              影响 {p.title}
            </button>
          ))}
          {it.effects.length > 0 && <Code className="effects" text={it.effects.join("; ")} />}
          <Conditions conds={it.cond ? [it.cond] : []} />
        </div>
      ))}
    </div>
  );
}

/**
 * The closest earlier node with a snapshot: entering there restores a complete
 * state, so the story can be played on into `key` instead of jumping straight
 * in (scenes that need earlier setup can break when entered directly).
 */
function nearestSnapshot(
  key: string,
  preds: Map<string, string[]>,
  snapshots: Set<string>,
): { key: string; hops: number } | null {
  const seen = new Set([key]);
  let frontier = [key];
  for (let hops = 1; hops <= 8 && frontier.length; hops++) {
    const next: string[] = [];
    for (const k of frontier)
      for (const p of preds.get(k) ?? []) {
        if (seen.has(p)) continue;
        if (snapshots.has(p)) return { key: p, hops };
        seen.add(p);
        next.push(p);
      }
    frontier = next;
  }
  return null;
}

export function Drawer() {
  const selected = useStore((s) => s.selected);
  const nodes = useStore((s) => s.nodes);
  const current = useStore((s) => s.status.current);
  const connected = useStore((s) => s.status.connected);
  const snapshots = useStore((s) => s.snapshots);
  const varTick = useStore((s) => s.varTick);
  const select = useStore((s) => s.select);
  const jumpTo = useStore((s) => s.jumpTo);
  const favorites = useStore((s) => s.favorites);
  const toggleFavorite = useStore((s) => s.toggleFavorite);
  const fetchEvals = useStore((s) => s.fetchEvals);
  const fetchVars = useStore((s) => s.fetchVars);
  const evals = useStore((s) => s.evals);
  const unlock = useStore((s) => s.status.unlock);
  const [detail, setDetail] = useState<NodeDetail | null>(null);
  const [showLines, setShowLines] = useState(false);

  useEffect(() => {
    setDetail(null);
    setShowLines(false);
    if (!selected) return;
    let alive = true;
    api.node(selected).then((d) => alive && setDetail(d)).catch(() => {});
    return () => {
      alive = false;
    };
  }, [selected]);

  const preds = useMemo(() => {
    const m = new Map<string, string[]>();
    for (const n of Object.values(nodes))
      for (const e of n.out)
        if (e.to && FLOW_KINDS.has(e.kind)) m.set(e.to, [...(m.get(e.to) ?? []), n.key]);
    return m;
  }, [nodes]);

  const byLabel = useMemo(() => {
    const m: Record<string, string> = {};
    for (const n of Object.values(nodes)) for (const l of n.labels) m[l] = n.key;
    return m;
  }, [nodes]);

  const node = selected ? nodes[selected] : undefined;
  const routes = (node?.out ?? []).filter((e) => e.to && nodes[e.to]);
  const dests = new Map<string, OutEdge[]>();
  for (const e of routes) dests.set(e.to!, [...(dests.get(e.to!) ?? []), e]);
  const dynamic = (node?.out ?? []).filter((e) => !e.to && e.text).map((e) => e.text!);
  // Menus only: an `if` that just changes a few lines is the author's code, not a choice.
  const choices = (detail?.beats ?? []).filter((b): b is MenuBeat => b.type === "choice");
  const exprs = [
    ...routes.flatMap((e) => stepsOf(e).flatMap((s) => (s.cond ? [s.cond] : []))),
    ...choices.flatMap((b) => b.items.flatMap((it) => (it.cond ? [it.cond] : []))),
  ];

  // Check the conditions and read the variables against the running game,
  // again whenever the story moves or a variable changes.
  const exprKey = exprs.join("\n");
  const pathKey = dynamic.join("\n");
  useEffect(() => {
    if (!connected) return;
    if (exprKey) void fetchEvals(exprKey.split("\n"));
    if (pathKey) void fetchVars(pathKey.split("\n"));
  }, [connected, exprKey, pathKey, varTick, fetchEvals, fetchVars]);

  if (!selected || !node) return null;
  const entry = snapshots.has(selected) ? null : nearestSnapshot(selected, preds, snapshots);
  const says = (detail?.beats ?? []).filter((b): b is Extract<Beat, { type: "say" }> => b.type === "say");
  const images = node.media.filter((m) => m.kind === "image");
  // Where it leads, split by whether the way is open now: the heading says it once.
  const reachable: [string, OutEdge[], State[]][] = [];
  const blocked: [string, OutEdge[], State[]][] = [];
  for (const [to, ways] of dests) {
    const states = ways.map((e) => wayState(e, evals, unlock));
    (states.every((s) => s === "blocked") ? blocked : reachable).push([to, ways, states]);
  }
  const starred = favorites.includes(selected);

  return (
    <aside className="drawer">
      <header className="drawer-head">
        <div>
          <div className="drawer-title">{node.title}</div>
          <div className="muted">
            {[node.lines ? `${node.lines} 句` : "", selected === current ? "当前" : ""].filter(Boolean).join(" · ")}
          </div>
        </div>
        <div className="drawer-tools">
          <button className={`icon star ${starred ? "on" : ""}`} onClick={() => toggleFavorite(selected)} title={starred ? "取消收藏" : "收藏"}>
            <Star size={16} fill={starred ? "currentColor" : "none"} />
          </button>
          <button className="icon" onClick={() => select(null)} title="关闭">
            <X size={16} />
          </button>
        </div>
      </header>

      <div className="drawer-scroll">
        {node.cover?.kind === "image" && <Thumb className="drawer-cover" file={node.cover.file} width={640} />}

        <div className="jump-box">
          <button className="primary" disabled={!connected} onClick={() => void jumpTo(selected)}>
            <Play size={14} fill="currentColor" />
            跳转
          </button>
          {entry && (
            <button disabled={!connected} onClick={() => void jumpTo(entry.key)} title={`往前 ${entry.hops} 步`}>
              从「{nodes[entry.key].title}」开始
            </button>
          )}
        </div>

        {(reachable.length > 0 || dynamic.length > 0) && (
          <section>
            <h4>去向</h4>
            {reachable.map(([to, ways, states]) => (
              <Destination key={to} from={selected} to={to} ways={ways} states={states} />
            ))}
            {dynamic.map((x, i) => (
              <DynamicRoute key={i} expr={x} byLabel={byLabel} />
            ))}
          </section>
        )}

        {blocked.length > 0 && (
          <section className="blocked">
            <h4>条件未满足</h4>
            {blocked.map(([to, ways, states]) => (
              <Destination key={to} from={selected} to={to} ways={ways} states={states} />
            ))}
          </section>
        )}

        {choices.length > 0 && (
          <section>
            <h4>选项</h4>
            {choices.map((b, i) => (
              <Choices key={i} beat={b} />
            ))}
          </section>
        )}

        {images.length > 1 && (
          <section>
            <h4>画面 <span className="count">{images.length}</span></h4>
            <div className="strip">
              {images.slice(0, 40).map((m) => (
                <Thumb key={m.file} file={m.file} width={160} title={m.name} />
              ))}
            </div>
          </section>
        )}

        {says.length > 0 && (
          <section>
            <h4>
              <span>
                台词 <span className="count">{says.length}</span>
              </span>
              <button className="link" onClick={() => setShowLines((v) => !v)}>
                {showLines ? "收起" : "展开"}
              </button>
            </h4>
            {(showLines ? says : says.slice(0, 5)).map((b, i) => (
              <p key={i} className="say">
                {b.who && <b>{b.who}：</b>}
                {b.what}
              </p>
            ))}
          </section>
        )}

        <section className="labels">{node.labels.join(", ")}</section>
      </div>
    </aside>
  );
}
