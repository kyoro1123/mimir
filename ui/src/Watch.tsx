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

export function WatchPanel() {
  const watch = useStore((s) => s.watch);
  const varValues = useStore((s) => s.varValues);
  const varTick = useStore((s) => s.varTick);
  const connected = useStore((s) => s.status.connected);
  const fetchVars = useStore((s) => s.fetchVars);
  const toggleWatch = useStore((s) => s.toggleWatch);
  const [names, setNames] = useState<string[]>([]);
  const [query, setQuery] = useState("");

  useEffect(() => {
    void fetchVars(watch);
  }, [watch, varTick, connected, fetchVars]);

  // Variables appear as the story goes on: reload the names when searching starts.
  const loadNames = () => {
    if (connected) api.varNames().then(setNames, () => setNames([]));
  };

  const q = query.trim().toLowerCase();
  const matches = q ? names.filter((n) => n.toLowerCase().includes(q) && !watch.includes(n)).slice(0, 30) : [];
  const add = (path: string) => {
    if (path && !watch.includes(path)) toggleWatch(path);
    setQuery("");
  };

  return (
    <div className="panel-body">
      <h3>监视变量</h3>
      <div className="search-box">
        <input
          className="search-input"
          value={query}
          disabled={!connected}
          placeholder={connected ? "搜索变量名，回车加入监视" : "启动游戏后可搜索变量"}
          onFocus={loadNames}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") add(matches[0] ?? query.trim());
            else if (e.key === "Escape") setQuery("");
          }}
        />
        {matches.length > 0 && (
          <div className="dropdown">
            {matches.map((n) => (
              <button key={n} onMouseDown={(e) => (e.preventDefault(), add(n))}>
                {n}
              </button>
            ))}
          </div>
        )}
      </div>
      {watch.length === 0 ? (
        <p className="muted small">
          搜索变量并加入监视后，可以展开列表和对象、点击数值修改，或用 ❄ 冻结（比如体力、金钱一直不减）。
          剧情推进时数值会自动刷新，变化的会高亮。右侧节点详情里的「修改」会把变量加到这里。
        </p>
      ) : (
        <div className="var-tree">
          {watch.map((p) => (
            <VarNode key={p} label={p} path={p} value={varValues[p]} onRemove={() => toggleWatch(p)} />
          ))}
        </div>
      )}
    </div>
  );
}
