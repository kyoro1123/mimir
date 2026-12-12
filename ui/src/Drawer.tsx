import { useEffect, useState } from "react";
import { api, mediaUrl, type Beat, type NodeDetail } from "./api";
import { useStore } from "./store";
import { useVarValues, VarRow } from "./Vars";

const KIND_LABEL: Record<string, string> = {
  choice: "选项",
  condition: "条件",
  jump: "跳转",
  seq: "继续",
  call: "调用",
  dynamic: "动态",
  screen: "界面按钮",
  ref: "引用",
  shared: "共享场景",
  learned: "实际走过",
};

function ChoiceBeat({
  beat,
  onGo,
}: {
  beat: Extract<Beat, { type: "choice" | "branch" }>;
  onGo: (key: string) => void;
}) {
  return (
    <div className={`beat-choice ${beat.key ? "key" : ""}`}>
      <div className="beat-choice-head">
        {beat.type === "choice" ? "选项" : "条件"}
        {beat.key ? " · ★ 影响后续剧情" : " · 只影响当下的台词"}
      </div>
      {beat.items.map((it, i) => (
        <div key={i} className="beat-choice-item">
          <span className="choice-text">{it.text ?? "（默认）"}</span>
          {it.cond && <code className="cond">if {it.cond}</code>}
          {it.lines > 0 && <span className="muted"> · {it.lines} 句</span>}
          {it.effects.length > 0 && <code className="effects">{it.effects.join("; ")}</code>}
          {it.impacts?.map((p) => (
            <button key={p.key} className="impact" onClick={() => onGo(p.key)} title={`变量 ${p.var}`}>
              → 在「{p.title}」被判断
            </button>
          ))}
        </div>
      ))}
    </div>
  );
}

export function Drawer() {
  const selected = useStore((s) => s.selected);
  const nodes = useStore((s) => s.nodes);
  const current = useStore((s) => s.status.current);
  const connected = useStore((s) => s.status.connected);
  const snapshots = useStore((s) => s.snapshots);
  const select = useStore((s) => s.select);
  const focus = useStore((s) => s.focus);
  const jumpTo = useStore((s) => s.jumpTo);
  const favorites = useStore((s) => s.favorites);
  const toggleFavorite = useStore((s) => s.toggleFavorite);
  const vars = useStore((s) => s.vars);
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

  // Variables this node's conditions test, for the editor below.
  const nodeVars = selected ? Object.keys(vars).filter((v) => vars[v].includes(selected)) : [];
  useVarValues(nodeVars);

  if (!selected) return null;
  const node = nodes[selected];
  if (!node) return null;
  const hasSnapshot = snapshots.has(selected);

  const jump = (mode: "auto" | "direct") => void jumpTo(selected, mode);

  const says = (detail?.beats ?? []).filter((b): b is Extract<Beat, { type: "say" }> => b.type === "say");
  const choices = (detail?.beats ?? []).filter(
    (b): b is Extract<Beat, { type: "choice" | "branch" }> => b.type === "choice" || b.type === "branch",
  );
  const images = node.media.filter((m) => m.kind === "image");

  return (
    <aside className="drawer">
      <header className="drawer-head">
        <div>
          <div className="drawer-title">{node.title}</div>
          <div className="muted small">
            {node.lines} 句 · {node.labels.length} 个 label{node.loop ? " · 含循环" : ""}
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
        {node.cover?.kind === "image" && (
          <img className="drawer-cover" src={mediaUrl(node.cover.file, 640)} alt="" />
        )}

        <div className="jump-box">
          <button className="primary" disabled={!connected} onClick={() => jump("auto")}>
            ▶ 跳转到此处
          </button>
          <div className="small muted">
            {hasSnapshot ? "有存档快照：将精确还原当时的状态" : "未走过此节点：直接跳转，变量可能不一致"}
          </div>
          {hasSnapshot && (
            <button className="link small" disabled={!connected} onClick={() => jump("direct")}>
              忽略快照，直接跳转
            </button>
          )}
        </div>

        {node.out.length > 0 && (
          <section>
            <h4>去向</h4>
            {node.out.map((e, i) =>
              e.to && nodes[e.to] ? (
                <button
                  key={i}
                  className="out-edge"
                  onClick={() => {
                    select(e.to);
                    focus(e.to as string);
                  }}
                >
                  <span className={`kind kind-${e.kind}`}>{KIND_LABEL[e.kind] ?? e.kind}</span>
                  <span className="out-text">
                    {e.text ?? ""}
                    {e.cond && e.cond !== e.text && <code className="cond">if {e.cond}</code>}
                  </span>
                  <span className="out-target">→ {nodes[e.to].title}</span>
                </button>
              ) : (
                <div key={i} className="out-edge muted">
                  <span className="kind">动态</span> {e.text}（目标未知）
                </div>
              ),
            )}
          </section>
        )}

        {choices.length > 0 && (
          <section>
            <h4>节点内的选择（不改变去向）</h4>
            {choices.map((b, i) => (
              <ChoiceBeat
                key={i}
                beat={b}
                onGo={(k) => {
                  select(k);
                  focus(k);
                }}
              />
            ))}
          </section>
        )}

        {nodeVars.length > 0 && (
          <section>
            <h4>条件里的变量</h4>
            <p className="muted small">
              {connected ? "改了之后，之后再判断的条件按新值走。回车确认。" : "启动游戏后可以查看和修改。"}
            </p>
            {nodeVars.map((v) => (
              <VarRow key={v} name={v} />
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

        <section className="muted small">labels: {node.labels.join(", ")}</section>
      </div>
    </aside>
  );
}
