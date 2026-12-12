// Node details, kept to what a player exploring the story needs: getting
// there; where the scene leads, each way told in the author's words (the
// choices to pick) with whether it is open now, and the conditions behind it
// folded away; then the content. Values are changed in the variables panel.

import { useEffect, useMemo, useState } from "react";
import { api, mediaUrl, type Beat, type NodeDetail, type OutEdge, type Step } from "./api";
import { Code } from "./Code";
import { FLOW_KINDS } from "./layout";
import { useStore } from "./store";

type MenuBeat = Extract<Beat, { items: unknown }>;

function stepsOf(e: OutEdge): Step[] {
  if (e.steps?.length) return e.steps;
  return e.cond ? [{ kind: "condition", text: null, cond: e.cond }] : [];
}

type State = "open" | "blocked" | "unknown" | "free";

/** Can this way be taken right now, judging by the conditions on it? */
function useWayState(conds: string[]): State {
  const evals = useStore((s) => s.evals);
  if (!conds.length) return "free";
  const r = conds.map((c) => evals[c]);
  return r.some((v) => v === false) ? "blocked" : r.every((v) => v === true) ? "open" : "unknown";
}

const STATE_TEXT: Record<State, string> = { open: "现在可以走", blocked: "现在走不了", unknown: "有条件", free: "" };

/**
 * The conditions on a way, folded away: the code is the author's, not the
 * player's language, so it is there to look into, not to read first.
 */
function Conditions({ conds }: { conds: string[] }) {
  const evals = useStore((s) => s.evals);
  const [open, setOpen] = useState(false);
  if (!conds.length) return null;
  return (
    <div className="conds">
      <button className="link small" onClick={() => setOpen((o) => !o)}>
        {open ? "▾" : "▸"} 条件（{conds.length}）
      </button>
      {open &&
        conds.map((c, i) => (
          <div key={i} className="cond-line">
            <span className={`check ${evals[c] === true ? "ok" : evals[c] === false ? "no" : ""}`}>
              {evals[c] === true ? "✓" : evals[c] === false ? "✗" : "?"}
            </span>
            <Code text={c} />
          </div>
        ))}
    </div>
  );
}

/** One way to a scene, in the author's words: the choices a player makes on it. */
function Way({ e }: { e: OutEdge }) {
  const steps = stepsOf(e);
  const conds = steps.flatMap((s) => (s.cond ? [s.cond] : []));
  const state = useWayState(conds);
  const unlock = useStore((s) => s.status.unlock);
  const setUnlock = useStore((s) => s.setUnlock);
  const picks = steps.filter((s) => s.kind !== "condition" && s.text);
  // A menu choice whose own condition fails: the unlock helper opens exactly this.
  const lockedChoice = steps.some((s) => s.kind === "choice" && s.cond) && state !== "open" && state !== "free";
  return (
    <div className={`way ${state}`}>
      <span className="way-how">
        {picks.length
          ? picks.map((s) => (s.kind === "screen" ? `界面「${s.text}」里的按钮` : `选「${s.text}」`)).join(" › ")
          : e.kind === "learned"
            ? "实际玩到过的走向"
            : conds.length
              ? "剧情自动判断"
              : "接着往下"}
      </span>
      {lockedChoice && unlock ? (
        <span className="state open" title="游戏里这个选项前面标 »">已解锁菜单选项</span>
      ) : (
        STATE_TEXT[state] && <span className={`state ${state}`}>{STATE_TEXT[state]}</span>
      )}
      {lockedChoice && !unlock && (
        <button className="link small" onClick={() => setUnlock(true)} title="剧情菜单里不满足条件的选项也能选（不写进存档）">
          解锁菜单选项
        </button>
      )}
      <Conditions conds={conds} />
    </div>
  );
}

/** A scene this one leads to, with every way there. */
function Destination({ to, ways }: { to: string; ways: OutEdge[] }) {
  const nodes = useStore((s) => s.nodes);
  const open = useStore((s) => s.open);
  return (
    <div className="dest">
      <button className="dest-target" onClick={() => open(to)}>
        → {nodes[to].title}
      </button>
      {ways.map((e, i) => (
        <Way key={i} e={e} />
      ))}
    </div>
  );
}

/** `jump expression ...`: where it points now, read from the running game. */
function DynamicRoute({ expr, byLabel }: { expr: string; byLabel: Record<string, string> }) {
  const value = useStore((s) => s.varValues[expr]);
  const connected = useStore((s) => s.status.connected);
  const nodes = useStore((s) => s.nodes);
  const open = useStore((s) => s.open);
  const label = value && /^['"](.+)['"]$/.exec(value.repr)?.[1];
  const key = label ? byLabel[label] : undefined;
  return (
    <div className="dest">
      {key ? (
        <button className="dest-target" onClick={() => open(key)}>
          → {nodes[key].title}
        </button>
      ) : (
        <div className="muted">→ 由游戏运行时决定</div>
      )}
      <div className="way">
        <span className="way-how muted small">
          {key
            ? "游戏现在算出来的去向"
            : !connected
              ? "启动游戏后可以看到它现在指向哪里"
              : value
                ? `现在的值：${value.repr}`
                : "进入这段剧情后才会算出来"}
        </span>
      </div>
      <div className="muted small">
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
          <span className="choice-text">「{it.text ?? "（默认）"}」</span>
          {it.lines > 0 && <span className="muted small"> {it.lines} 句</span>}
          {it.impacts?.map((p) => (
            <button key={p.key} className="impact" onClick={() => open(p.key)} title={`变量 ${p.var}`}>
              影响「{p.title}」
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
  const lastJump = useStore((s) => s.lastJump);
  const undoJump = useStore((s) => s.undoJump);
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
  const hasSnapshot = snapshots.has(selected);
  const entry = hasSnapshot ? null : nearestSnapshot(selected, preds, snapshots);
  const says = (detail?.beats ?? []).filter((b): b is Extract<Beat, { type: "say" }> => b.type === "say");
  const images = node.media.filter((m) => m.kind === "image");

  return (
    <aside className="drawer">
      <header className="drawer-head">
        <div>
          <div className="drawer-title">{node.title}</div>
          <div className="muted small">
            {node.lines} 句{node.loop ? " · 含循环" : ""}
            {selected === current ? " · 当前所在" : ""}
          </div>
        </div>
        <div className="drawer-tools">
          <button
            className={`icon star ${favorites.includes(selected) ? "on" : ""}`}
            onClick={() => toggleFavorite(selected)}
            title={favorites.includes(selected) ? "取消收藏" : "收藏，在左侧快速访问"}
          >
            {favorites.includes(selected) ? "★" : "☆"}
          </button>
          <button className="icon" onClick={() => select(null)} aria-label="关闭">
            ✕
          </button>
        </div>
      </header>

      <div className="drawer-scroll">
        {node.cover?.kind === "image" && <img className="drawer-cover" src={mediaUrl(node.cover.file, 640)} alt="" />}

        <div className="jump-box">
          <button className="primary" disabled={!connected} onClick={() => void jumpTo(selected, "auto")}>
            ▶ 跳转到此处
          </button>
          <div className="small muted">
            {hasSnapshot ? "有存档快照：会精确还原当时的状态" : "还没走过这里：直接跳转，变量可能和正常游玩不一样"}
          </div>
          {hasSnapshot && (
            <button className="link small" disabled={!connected} onClick={() => void jumpTo(selected, "direct")}>
              忽略快照，直接跳转
            </button>
          )}
          {entry && (
            <div className="entry small">
              更稳妥：从往前 {entry.hops} 步的「{nodes[entry.key].title}」进入（有快照，状态完整），再玩到这里。
              <button className="link small" disabled={!connected} onClick={() => void jumpTo(entry.key, "auto")}>
                从那里进入
              </button>
            </div>
          )}
          {lastJump && (
            <button
              className="link small"
              disabled={!connected}
              onClick={() => void undoJump()}
              title="游戏读取跳转前自动保存的状态"
            >
              ↶ 撤回刚才跳到「{nodes[lastJump.to]?.title}」
              {lastJump.from && nodes[lastJump.from] ? `，回到「${nodes[lastJump.from].title}」` : ""}
            </button>
          )}
        </div>

        {(routes.length > 0 || dynamic.length > 0) && (
          <section>
            <h4>可以去哪里</h4>
            {(dynamic.length > 0 || routes.some((e) => e.kind === "screen")) && (
              <p className="hint small">由游戏界面决定的去向，解锁要求不在这里列出。</p>
            )}
            {[...dests].map(([to, ways]) => (
              <Destination key={to} to={to} ways={ways} />
            ))}
            {dynamic.map((x, i) => (
              <DynamicRoute key={i} expr={x} byLabel={byLabel} />
            ))}
          </section>
        )}

        {choices.length > 0 && (
          <section>
            <h4>这里的选择</h4>
            {choices.map((b, i) => (
              <Choices key={i} beat={b} />
            ))}
          </section>
        )}

        {images.length > 1 && (
          <section>
            <h4>场景（{images.length}）</h4>
            <div className="strip">
              {images.slice(0, 40).map((m) => (
                <img key={m.file} src={mediaUrl(m.file, 160)} loading="lazy" title={m.name} alt="" />
              ))}
            </div>
          </section>
        )}

        {says.length > 0 && (
          <section>
            <h4>
              台词（{says.length}）
              <button className="link small" onClick={() => setShowLines((v) => !v)}>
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

        <section className="muted small">label：{node.labels.join(", ")}</section>
      </div>
    </aside>
  );
}
