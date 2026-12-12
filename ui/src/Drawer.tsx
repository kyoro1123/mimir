// Node details, kept to what a player exploring the story needs: getting
// there, where the scene leads and the conditions on each way (checked
// against the running game; variables show their value on hover), then the
// content. Changing values happens in the variables panel.

import { useEffect, useMemo, useState } from "react";
import { api, mediaUrl, type Beat, type NodeDetail, type OutEdge, type Step } from "./api";
import { Code, VarToken } from "./Code";
import { FLOW_KINDS } from "./layout";
import { useStore } from "./store";

const KIND_TAG: Partial<Record<OutEdge["kind"], string>> = {
  screen: "界面按钮",
  call: "调用",
  shared: "共享场景",
  ref: "引用",
  learned: "实际走过",
};

function stepsOf(e: OutEdge): Step[] {
  if (e.steps?.length) return e.steps;
  return e.cond ? [{ kind: "condition", text: null, cond: e.cond }] : [];
}

/** Does the condition hold right now: ✓ / ✗, or ? when it cannot be told safely. */
function Check({ expr }: { expr: string }) {
  const v = useStore((s) => s.evals[expr]);
  const title =
    v === true ? "当前满足" : v === false ? "当前不满足" : "无法判断（游戏未连接，或条件里调用了函数）";
  return (
    <span className={`check ${v === true ? "ok" : v === false ? "no" : ""}`} title={title}>
      {v === true ? "✓" : v === false ? "✗" : "?"}
    </span>
  );
}

function StepLine({ step }: { step: Step }) {
  if (step.kind === "screen") return <div className="step">在界面「{step.text}」里点按钮</div>;
  if (step.kind === "choice")
    return (
      <div className="step">
        选「{step.text}」
        {step.cond && (
          <>
            ，需要 <Code text={step.cond} /> <Check expr={step.cond} />
          </>
        )}
      </div>
    );
  return step.cond ? (
    <div className="step">
      如果 <Code text={step.cond} /> <Check expr={step.cond} />
    </div>
  ) : (
    <div className="step muted">否则（前面的条件都不成立）</div>
  );
}

function Route({ e }: { e: OutEdge }) {
  const nodes = useStore((s) => s.nodes);
  const evals = useStore((s) => s.evals);
  const open = useStore((s) => s.open);
  const steps = stepsOf(e);
  const results = steps.filter((s) => s.cond).map((s) => evals[s.cond!]);
  const state = results.some((r) => r === false) ? "blocked" : results.length && results.every((r) => r) ? "open" : "";
  return (
    <div className={`route ${state}`}>
      <button className="route-target" onClick={() => open(e.to!)}>
        → {nodes[e.to!].title}
        {KIND_TAG[e.kind] && <span className="tag">{KIND_TAG[e.kind]}</span>}
      </button>
      {steps.map((s, i) => (
        <StepLine key={i} step={s} />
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
    <div className="route">
      <div className="step">
        由游戏运行时决定：<Code text={expr} />
      </div>
      {key ? (
        <button className="route-target" onClick={() => open(key)}>
          现在指向 → {nodes[key].title}
        </button>
      ) : (
        <div className="muted small">
          {!connected
            ? "启动游戏后可以看到它现在指向哪里。"
            : value
              ? `现在的值：${value.repr}`
              : "现在还没有值：进入这段剧情后才会算出来。"}
        </div>
      )}
    </div>
  );
}

function ChoiceBeat({ beat }: { beat: Extract<Beat, { type: "choice" | "branch" }> }) {
  const open = useStore((s) => s.open);
  return (
    <div className={`beat-choice ${beat.key ? "key" : ""}`}>
      <div className="beat-choice-head">
        {beat.type === "choice" ? "选项" : "条件"}
        {beat.key ? " · ★ 影响后续剧情" : " · 只影响当下的台词"}
      </div>
      {beat.items.map((it, i) => (
        <div key={i} className="beat-choice-item">
          <span className="choice-text">{it.text ?? "（默认）"}</span>
          {it.cond && (
            <span className="cond">
              需要 <Code text={it.cond} /> <Check expr={it.cond} />
            </span>
          )}
          {it.lines > 0 && <span className="muted"> · {it.lines} 句</span>}
          {it.effects.length > 0 && <Code className="effects" text={it.effects.join("; ")} />}
          {it.impacts?.map((p) => (
            <button key={p.key} className="impact" onClick={() => open(p.key)} title={`变量 ${p.var}`}>
              → 在「{p.title}」被判断
            </button>
          ))}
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
  const dynamic = (node?.out ?? []).filter((e) => !e.to && e.text).map((e) => e.text!);
  const choices = (detail?.beats ?? []).filter(
    (b): b is Extract<Beat, { type: "choice" | "branch" }> => b.type === "choice" || b.type === "branch",
  );
  const exprs = [
    ...routes.flatMap((e) => stepsOf(e).flatMap((s) => (s.cond ? [s.cond] : []))),
    ...choices.flatMap((b) => b.items.flatMap((it) => (it.cond ? [it.cond] : []))),
  ];
  const paths = dynamic;

  // Check the conditions and read the variables against the running game,
  // again whenever the story moves or a variable changes.
  const exprKey = exprs.join("\n");
  const pathKey = paths.join("\n");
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
            {routes.map((e, i) => (
              <Route key={i} e={e} />
            ))}
            {dynamic.map((x, i) => (
              <DynamicRoute key={i} expr={x} byLabel={byLabel} />
            ))}
          </section>
        )}

        {choices.length > 0 && (
          <section>
            <h4>这里的选择（不改变去向）</h4>
            {choices.map((b, i) => (
              <ChoiceBeat key={i} beat={b} />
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
