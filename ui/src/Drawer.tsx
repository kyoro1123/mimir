// Node details, kept to what a player exploring the story needs: getting
// there; where the scene leads, each way told in the author's words (the
// choices to pick) with whether it is open now, and the conditions behind it
// folded away; then the content. Values are changed in the variables panel.

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { api, type Beat, type Impact, type NodeDetail, type OutEdge, type Step } from "./api";
import {
  ChevronDown,
  ChevronRight,
  ChevronUp,
  CodeXml,
  CornerDownRight,
  History,
  LocateFixed,
  LockOpen,
  MessageSquare,
  Play,
  RectangleHorizontal,
  Star,
} from "lucide-react";
import { Count } from "./Count";
import { push } from "./core/export";
import { RE_ASSIGN } from "./core/graph";
import { Code } from "./Code";
import { plain } from "./text";
import { useStore } from "./store";
import { Thumb } from "./Thumb";
import { useT } from "./i18n";

type MenuBeat = Extract<Beat, { items: unknown }>;

function stepsOf(e: OutEdge): Step[] {
  if (e.steps?.length) return e.steps;
  return e.cond ? [{ kind: "condition", text: null, cond: e.cond }] : [];
}

/** What must hold on the way. */
const condsOf = (e: OutEdge) => stepsOf(e).flatMap((s) => (s.cond ? [s.cond] : []));

type State = "open" | "blocked" | "unknown";

/** Can this way be taken right now? A locked menu choice is open while the unlock helper is on. */
function wayState(e: OutEdge, evals: Record<string, boolean | null>, unlock: boolean): State {
  const r = condsOf(e).map((c) => evals[c]);
  if (r.some((v) => v === false)) return unlock && stepsOf(e).some((s) => s.kind === "choice" && s.cond) ? "open" : "blocked";
  return r.every((v) => v === true) ? "open" : "unknown";
}

/** The conditions on a way, folded: the author's code is there to look into, not to read first. */
function Conditions({ conds }: { conds: string[] }) {
  const t = useT();
  const evals = useStore((s) => s.evals);
  const [open, setOpen] = useState(false);
  if (!conds.length) return null;
  const Chevron = open ? ChevronDown : ChevronRight;
  return (
    <div className="conds">
      <button className="fold" onClick={() => setOpen((o) => !o)}>
        <Count icon={CodeXml} n={conds.length} tip={t("count.conds", { n: conds.length })} />
        <Chevron size={12} />
      </button>
      {open &&
        conds.map((c, i) => (
          <div key={i} className="cond-line">
            <span
              className={`check ${evals[c] === true ? "ok" : evals[c] === false ? "no" : ""}`}
              data-tip={t(evals[c] === true ? "cond.met" : evals[c] === false ? "cond.unmet" : "cond.unknown")}
            />
            <Code text={c} />
          </div>
        ))}
    </div>
  );
}

/** One way to a scene, in the author's words: the choices a player makes on it. */
function Way({ e, state }: { e: OutEdge; state: State }) {
  const t = useT();
  const steps = stepsOf(e);
  const conds = condsOf(e);
  const unlock = useStore((s) => s.status.unlock);
  const setUnlock = useStore((s) => s.setUnlock);
  const picks = steps.filter((s) => s.kind !== "condition" && s.text);
  const unlockable = state === "blocked" && !unlock && steps.some((s) => s.kind === "choice" && s.cond);
  if (!picks.length && !conds.length && e.kind !== "learned") return null;
  return (
    <div className="way">
      {picks.length > 0 && (
        <span className="way-how">{picks.map((s) => (s.kind === "screen" ? t("drawer.screen", { name: s.text! }) : plain(s.text!))).join(" → ")}</span>
      )}
      {e.kind === "learned" && (
        <span className="muted" data-tip={t("drawer.played")}>
          <History size={12} />
        </span>
      )}
      {unlockable && (
        <button className="link" onClick={() => setUnlock(true)} data-tip={t("drawer.unlock")}>
          <LockOpen size={12} />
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
  const t = useT();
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
        <div className="dest-target muted">{t("drawer.gameDecides")}</div>
      )}
      <div className="way muted">
        <Code text={expr} />
      </div>
    </div>
  );
}

/** The nodes that test a variable an effect sets: where this choice shows up again. */
function UsedIn({ places }: { places: Impact[] }) {
  const t = useT();
  const open = useStore((s) => s.open);
  return (
    <div className="used-in">
      <CornerDownRight size={12} />
      {t("drawer.usedIn")}
      {places.map((p) => (
        <button key={p.key} className="node-chip" onClick={() => open(p.key)}>
          <RectangleHorizontal size={11} />
          {p.title}
        </button>
      ))}
    </div>
  );
}

/** The variable an effect line assigns, as impacts name it. */
const assigned = (line: string) => RE_ASSIGN.exec(line)?.[1].replace(/^store\./, "");

/** A menu in this scene whose choices do not change where it goes: each one,
 *  and hanging from it what it changes and where that is read again. */
function Choices({ beat }: { beat: MenuBeat }) {
  const t = useT();
  return (
    <div className="dest">
      {beat.items.map((it, i) => (
        <div key={i} className="choice">
          <div className="choice-head">
            <span className="choice-text">{it.text ? plain(it.text) : t("drawer.default")}</span>
            {it.lines > 0 && <Count icon={MessageSquare} n={it.lines} tip={t("count.branchLines", { n: it.lines })} />}
          </div>
          {(it.effects.length > 0 || it.cond) && (
            <div className="choice-body">
              {it.effects.map((line, j) => {
                const places = it.impacts?.filter((p) => p.var === assigned(line)) ?? [];
                return (
                  <div key={j}>
                    <Code className="effect" text={line} />
                    {places.length > 0 && <UsedIn places={places} />}
                  </div>
                );
              })}
              <Conditions conds={it.cond ? [it.cond] : []} />
            </div>
          )}
        </div>
      ))}
    </div>
  );
}

/**
 * Pictures and lines open the same way: a first few, and a chevron in the
 * heading for the rest. `open` is kept by the drawer: it folds again only for
 * another scene, not when the same one is read again.
 */
function Fold<T>(p: { title: string; items: T[]; shown: number; open: boolean; setOpen: (o: boolean) => void; children: (items: T[]) => ReactNode }) {
  const t = useT();
  return (
    <section>
      <h4>
        <span>
          {p.title} <span className="count">{p.items.length}</span>
        </span>
        {p.items.length > p.shown && (
          <button className="icon fold-all" onClick={() => p.setOpen(!p.open)} data-tip={t(p.open ? "drawer.fewer" : "drawer.more")}>
            {p.open ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
          </button>
        )}
      </h4>
      {p.children(p.open ? p.items : p.items.slice(0, p.shown))}
    </section>
  );
}

export function Drawer() {
  const t = useT();
  const selected = useStore((s) => s.selected);
  const nodes = useStore((s) => s.nodes);
  const current = useStore((s) => s.status.current);
  const connected = useStore((s) => s.status.connected);
  const varTick = useStore((s) => s.varTick);
  const jumpTo = useStore((s) => s.jumpTo);
  const favorites = useStore((s) => s.favorites);
  const toggleFavorite = useStore((s) => s.toggleFavorite);
  const fetchEvals = useStore((s) => s.fetchEvals);
  const fetchVars = useStore((s) => s.fetchVars);
  const evals = useStore((s) => s.evals);
  const unlock = useStore((s) => s.status.unlock);
  const [detail, setDetail] = useState<NodeDetail | null>(null);
  const [allLines, setAllLines] = useState(false);
  const [allImages, setAllImages] = useState(false);

  // The drawer stays open: it shows the picked node, else where the game is. The
  // old node stays until the new one is read, so it never flashes empty: also
  // while there is neither (a jump from the main menu, until the game gets
  // there). Read again when the story is (a new version): the same scene may
  // have new lines. What was unfolded folds again only for another scene.
  const want = selected ?? current;
  const wantNode = useStore((s) => (want ? s.nodes[want] : undefined));
  const shownKey = useRef<string | null>(null);
  useEffect(() => {
    if (!want) return;
    let alive = true;
    api
      .node(want)
      .then((d) => {
        if (!alive) return;
        setDetail(d);
        if (shownKey.current !== d.key) (setAllLines(false), setAllImages(false));
        shownKey.current = d.key;
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [want, wantNode]);
  const key = detail?.key;

  const byLabel = useMemo(() => {
    const m: Record<string, string> = {};
    for (const n of Object.values(nodes)) for (const l of n.labels) m[l] = n.key;
    return m;
  }, [nodes]);

  const node = key ? nodes[key] : undefined;
  const routes = (node?.out ?? []).filter((e) => e.to && nodes[e.to]);
  const dests = new Map<string, OutEdge[]>();
  for (const e of routes) push(dests, e.to!, e);
  const dynamic = (node?.out ?? []).filter((e) => !e.to && e.text).map((e) => e.text!);
  // Menus only: an `if` that just changes a few lines is the author's code, not a choice.
  const choices = (detail?.beats ?? []).filter((b): b is MenuBeat => b.type === "choice");
  const exprs = [
    ...routes.flatMap(condsOf),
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

  if (!key || !node)
    return (
      <aside className="drawer glass">
        <div className="drawer-empty muted">
          <p>{t("drawer.none")}</p>
          <p className="small">{t("drawer.noneHint")}</p>
        </div>
      </aside>
    );
  const says = (detail?.beats ?? []).filter((b): b is Extract<Beat, { type: "say" }> => b.type === "say");
  const images = node.media.filter((m) => m.kind === "image");
  // Where it leads, split by whether the way is open now: the heading says it once.
  const reachable: [string, OutEdge[], State[]][] = [];
  const blocked: [string, OutEdge[], State[]][] = [];
  for (const [to, ways] of dests) {
    const states = ways.map((e) => wayState(e, evals, unlock));
    (states.every((s) => s === "blocked") ? blocked : reachable).push([to, ways, states]);
  }
  const starred = favorites.includes(key);
  const cover = node.cover?.kind === "image" ? node.cover.file : null;
  const tools = (
    <div className="drawer-tools">
      <button className={`icon star ${starred ? "on" : ""}`} onClick={() => toggleFavorite(key)} data-tip={t(starred ? "star.remove" : "star.add")}>
        <Star size={16} fill={starred ? "currentColor" : "none"} />
      </button>
    </div>
  );

  return (
    <aside className="drawer glass">
      {/* A new node fades in over the glass: brief, and only opacity, so it is cheap. */}
      <div key={key} className="drawer-body">
        {/* The scene's picture is its poster: name and the way in sit on it. */}
        <header className={`drawer-head ${cover ? "hero" : ""}`}>
          {cover && <Thumb className="hero-img" file={cover} width={760} />}
          {cover && tools}
          <div className="head-row">
            <div className="head-text">
              <div className="drawer-title">{node.title}</div>
              <div className="head-meta">
                {node.lines > 0 && <Count icon={MessageSquare} n={node.lines} tip={t("count.lines", { n: node.lines })} />}
                {key === current && <LocateFixed size={12} className="here" />}
              </div>
            </div>
            <button className="primary jump" disabled={!connected} onClick={() => void jumpTo(key)} data-tip={t(connected ? "drawer.jump" : "drawer.jumpOffline")}>
              <Play size={14} fill="currentColor" />
            </button>
            {!cover && tools}
          </div>
        </header>

        <div className="drawer-scroll">
          {(reachable.length > 0 || dynamic.length > 0) && (
            <section>
              <h4>{t("drawer.leadsTo")}</h4>
              {reachable.map(([to, ways, states]) => (
                <Destination key={to} from={key} to={to} ways={ways} states={states} />
              ))}
              {dynamic.map((x, i) => (
                <DynamicRoute key={i} expr={x} byLabel={byLabel} />
              ))}
            </section>
          )}

          {blocked.length > 0 && (
            <section className="blocked">
              <h4>{t("drawer.unmet")}</h4>
              {blocked.map(([to, ways, states]) => (
                <Destination key={to} from={key} to={to} ways={ways} states={states} />
              ))}
            </section>
          )}

          {choices.length > 0 && (
            <section>
              <h4>{t("drawer.choices")}</h4>
              {choices.map((b, i) => (
                <Choices key={i} beat={b} />
              ))}
            </section>
          )}

          {images.length > 1 && (
            <Fold title={t("drawer.images")} items={images} shown={9} open={allImages} setOpen={setAllImages}>
              {(shown) => (
                <div className="strip">
                  {shown.map((m) => (
                    <Thumb key={m.file} file={m.file} width={160} />
                  ))}
                </div>
              )}
            </Fold>
          )}

          {says.length > 0 && (
            <Fold title={t("drawer.lines")} items={says} shown={5} open={allLines} setOpen={setAllLines}>
              {(shown) =>
                shown.map((b, i) => (
                  <p key={i} className="say">
                    {b.who && <b>{t("drawer.said", { who: b.who })}</b>}
                    {plain(b.what)}
                  </p>
                ))
              }
            </Fold>
          )}
        </div>
      </div>
    </aside>
  );
}
