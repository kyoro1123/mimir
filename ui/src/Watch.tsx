// Watch panel, a debugger-style variable inspector: the player searches the
// variables a save holds, watches some, expands lists / dicts / objects and
// edits values in place. Values refresh whenever the story moves, and the ones
// that changed light up for a moment.

import { useEffect, useRef, useState } from "react";
import { api, type VarChild, type VarValue } from "./api";
import { useStore } from "./store";

/** True for a moment after `repr` changes. */
function useChanged(repr: string | undefined): boolean {
  const prev = useRef(repr);
  const [on, setOn] = useState(false);
  useEffect(() => {
    const was = prev.current;
    prev.current = repr;
    if (was === undefined || repr === undefined || was === repr) return;
    setOn(true);
    const t = window.setTimeout(() => setOn(false), 2500);
    return () => window.clearTimeout(t);
  }, [repr]);
  return on;
}

function VarNode({
  label,
  path,
  value,
  level = 0,
  onRemove,
}: {
  label: string;
  /** null: shown but not addressable (a set element). */
  path: string | null;
  /** undefined: not loaded yet; null: undefined in the game. */
  value: VarValue | null | undefined;
  level?: number;
  onRemove?: () => void;
}) {
  const frozen = useStore((s) => (path ? s.frozen[path] : undefined));
  const freeze = useStore((s) => s.freeze);
  const connected = useStore((s) => s.status.connected);
  const varTick = useStore((s) => s.varTick);
  const setVar = useStore((s) => s.setVar);
  const [open, setOpen] = useState(false);
  const [kids, setKids] = useState<VarChild[]>([]);
  const [draft, setDraft] = useState<string | null>(null);
  const changed = useChanged(value?.repr);
  const expandable = (value?.size ?? 0) > 0;
  const editable = connected && path !== null;

  useEffect(() => {
    if (!open || !path || !connected) return;
    let alive = true;
    api.varChildren(path).then(
      (k) => alive && setKids(k),
      () => alive && setKids([]),
    );
    return () => {
      alive = false;
    };
  }, [open, path, connected, varTick]);

  const commit = () => {
    if (draft !== null && path) void setVar(path, draft);
    setDraft(null);
  };

  let shown;
  if (draft !== null)
    shown = (
      <input
        className="var-input"
        autoFocus
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") commit();
          else if (e.key === "Escape") setDraft(null);
        }}
        onBlur={() => setDraft(null)}
        title="回车确认。Python 写法：5、True、'kim'、[1, 2]"
      />
    );
  else if (value === undefined) shown = <span className="var-value muted">…</span>;
  else if (value === null) shown = <span className="var-value muted">未定义</span>;
  else if (value.type === "bool" && editable)
    shown = (
      <button className="var-bool" onClick={() => void setVar(path!, value.repr === "True" ? "False" : "True")}>
        {value.repr}
      </button>
    );
  else
    shown = (
      <span
        className={`var-value ${editable ? "editable" : ""}`}
        title={editable ? `${value.repr}\n点击修改` : value.repr}
        onClick={editable ? () => setDraft(value.repr) : undefined}
      >
        {value.repr}
      </span>
    );

  return (
    <>
      <div className={`var-row ${changed ? "changed" : ""}`} style={{ paddingLeft: level * 14 }}>
        <button className="twisty" disabled={!expandable} onClick={() => setOpen((o) => !o)}>
          {expandable ? (open ? "▾" : "▸") : ""}
        </button>
        <span className="var-label" title={path ?? label}>
          {label}
        </span>
        {value?.saved === false && (
          <span className="tag temp" title="不在存档里：游戏会临时重算，读档后重置">
            临时
          </span>
        )}
        {value && <span className="var-type">{value.type}</span>}
        {shown}
        {onRemove && value && path && (
          <button
            className={`icon small freeze ${frozen !== undefined ? "on" : ""}`}
            onClick={() => freeze(path, frozen !== undefined ? null : value.repr)}
            title={frozen !== undefined ? `已冻结在 ${frozen}，点击解冻` : "冻结：游戏里一直保持现在的值（体力、金钱等）"}
          >
            ❄
          </button>
        )}
        {onRemove && (
          <button className="icon small" onClick={onRemove} aria-label="取消监视" title="取消监视">
            ✕
          </button>
        )}
      </div>
      {open &&
        kids.map((k) => <VarNode key={k.label} label={k.label} path={k.path} value={k} level={level + 1} />)}
    </>
  );
}

/** The last steps of a path, which name the value: `…['service'].level`. */
function tail(path: string): string {
  const parts = path.match(/\.[A-Za-z_]\w*|\[[^\]]+\]|^[A-Za-z_]\w*/g) ?? [path];
  return (parts.length > 2 ? "…" : "") + parts.slice(-2).join("");
}

type Hit = { path: string; repr: string; type: string };
type Narrow = "up" | "down" | "changed" | "same" | string; // or "=value"

function keep(mode: Narrow, before: string, now: string): boolean {
  const a = Number(before);
  const b = Number(now);
  const numeric = !Number.isNaN(a) && !Number.isNaN(b);
  if (mode === "up") return numeric && b > a;
  if (mode === "down") return numeric && b < a;
  if (mode === "changed") return now !== before;
  if (mode === "same") return now === before;
  const want = mode.slice(1).trim();
  return now === want || now === `'${want}'` || (numeric && Number(want) === b);
}

/**
 * Find a variable without knowing its name: words match whole paths at any
 * depth (what the game shows in Chinese works too, through its translation
 * table), `=3` matches a value. Like Cheat Engine's next scan, the hits can
 * then be narrowed after the value changes in the game.
 */
function Finder() {
  const connected = useStore((s) => s.status.connected);
  const watch = useStore((s) => s.watch);
  const toggleWatch = useStore((s) => s.toggleWatch);
  const notify = useStore((s) => s.notify);
  const [query, setQuery] = useState("");
  const [hits, setHits] = useState<Hit[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [next, setNext] = useState("");

  const search = async () => {
    if (!query.trim()) return setHits(null);
    setBusy(true);
    try {
      setHits(await api.varSearch(query.trim()));
    } catch (e) {
      notify(`搜索失败：${(e as Error).message}`, "error");
    } finally {
      setBusy(false);
    }
  };

  const narrow = async (mode: Narrow) => {
    if (!hits) return;
    setBusy(true);
    try {
      const now = await api.varValues(hits.map((h) => h.path));
      setHits(
        hits.flatMap((h) => {
          const v = now[h.path];
          return v && keep(mode, h.repr, v.repr) ? [{ ...h, repr: v.repr }] : [];
        }),
      );
    } catch (e) {
      notify(`筛选失败：${(e as Error).message}`, "error");
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <input
        className="search-input"
        value={query}
        disabled={!connected}
        placeholder={connected ? "关键词或 =数值，回车搜索" : "启动游戏后可搜索变量"}
        title="例：侍奉等级、service level、=3、level =3"
        onChange={(e) => setQuery(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") void search();
          else if (e.key === "Escape") (setQuery(""), setHits(null));
        }}
      />
      {busy && <p className="muted small">搜索中…</p>}
      {hits && !busy && (
        <div className="finder">
          <div className="finder-head small">
            <span>找到 {hits.length >= 200 ? "200+" : hits.length} 个</span>
            <button className="link small" onClick={() => setHits(null)}>
              清除
            </button>
          </div>
          {hits.length > 1 && (
            <div className="narrow small">
              <span className="muted">游戏里数值变了之后，在结果里继续找：</span>
              <div className="narrow-row">
                <button onClick={() => void narrow("up")}>变大</button>
                <button onClick={() => void narrow("down")}>变小</button>
                <button onClick={() => void narrow("changed")}>变了</button>
                <button onClick={() => void narrow("same")}>没变</button>
                <input
                  className="search-input"
                  value={next}
                  placeholder="= 新值"
                  onChange={(e) => setNext(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && next.trim()) void narrow("=" + next.replace(/^=/, ""));
                  }}
                />
              </div>
            </div>
          )}
          {hits.length === 0 && <p className="muted small">没有找到。换个关键词，或用 =数值 按游戏里看到的数字找。</p>}
          {hits.slice(0, 100).map((h) => (
            <button
              key={h.path}
              className="hit"
              disabled={watch.includes(h.path)}
              onClick={() => toggleWatch(h.path)}
              title={`${h.path}\n点击加入监视`}
            >
              <span className="hit-name">{tail(h.path)}</span>
              <span className="hit-value">{h.repr}</span>
              <span className="hit-path">{h.path}</span>
            </button>
          ))}
        </div>
      )}
    </>
  );
}

export function WatchPanel() {
  const watch = useStore((s) => s.watch);
  const varValues = useStore((s) => s.varValues);
  const varTick = useStore((s) => s.varTick);
  const connected = useStore((s) => s.status.connected);
  const fetchVars = useStore((s) => s.fetchVars);
  const toggleWatch = useStore((s) => s.toggleWatch);

  useEffect(() => {
    void fetchVars(watch);
  }, [watch, varTick, connected, fetchVars]);

  return (
    <div className="panel-body">
      <h3>找变量</h3>
      <Finder />
      <h3>监视</h3>
      {watch.length === 0 ? (
        <p className="muted small">
          用上面的搜索找到变量，点一下加入监视。可以展开列表和对象、点击数值修改，或用 ❄ 冻结（体力、金钱一直不减）。
          剧情推进时数值自动刷新，变了的会高亮。
          <br />
          搜索范围是存档里的全部数值，包括嵌在角色、物品等对象深处的。找不到名字时：输入游戏里看到的数字（如 =1），等它在游戏里变化后点「变大」「变了」，几轮就能锁定。
        </p>
      ) : (
        <div className="var-tree">
          {watch.map((p) => (
            <VarNode key={p} label={tail(p)} path={p} value={varValues[p]} onRemove={() => toggleWatch(p)} />
          ))}
        </div>
      )}
    </div>
  );
}
