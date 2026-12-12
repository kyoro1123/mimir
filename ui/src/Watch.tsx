// Variables panel, like MTool's: every variable a save holds, listed with its
// value; lists, dicts and the game's objects open in place to show all their
// fields, and any value is edited where it is shown. A filter narrows the
// list by name; Enter also looks inside the structures. Pinned values stay on
// top and can be frozen. Values refresh as the story moves; changes light up.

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
  pinnedRow = false,
}: {
  label: string;
  /** null: shown but not addressable (a set element). */
  path: string | null;
  /** undefined: not loaded yet; null: undefined in the game. */
  value: VarValue | null | undefined;
  level?: number;
  /** A row of the pinned list: it can be frozen. */
  pinnedRow?: boolean;
}) {
  const frozen = useStore((s) => (path ? s.frozen[path] : undefined));
  const freeze = useStore((s) => s.freeze);
  const pinned = useStore((s) => (path ? s.watch.includes(path) : false));
  const togglePin = useStore((s) => s.toggleWatch);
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
        {pinnedRow && value && path && (
          <button
            className={`icon small freeze ${frozen !== undefined ? "on" : ""}`}
            onClick={() => freeze(path, frozen !== undefined ? null : value.repr)}
            title={frozen !== undefined ? `已冻结在 ${frozen}，点击解冻` : "冻结：游戏里一直保持现在的值（体力、金钱等）"}
          >
            ❄
          </button>
        )}
        {path && (
          <button
            className={`icon small pin ${pinned ? "on" : ""}`}
            onClick={() => togglePin(path)}
            title={pinned ? "取消固定" : "固定到上方，可以冻结"}
          >
            📌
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

type Row = VarValue & { path: string };

export function WatchPanel() {
  const watch = useStore((s) => s.watch);
  const varValues = useStore((s) => s.varValues);
  const varTick = useStore((s) => s.varTick);
  const connected = useStore((s) => s.status.connected);
  const fetchVars = useStore((s) => s.fetchVars);
  const notify = useStore((s) => s.notify);
  const [all, setAll] = useState<Row[]>([]);
  const [filter, setFilter] = useState("");
  const [inside, setInside] = useState<Row[] | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    void fetchVars(watch);
  }, [watch, varTick, connected, fetchVars]);

  // The whole list follows the story too, a moment after it settles.
  useEffect(() => {
    if (!connected) return setAll([]);
    const t = window.setTimeout(() => api.varList().then(setAll, () => setAll([])), 400);
    return () => window.clearTimeout(t);
  }, [connected, varTick]);

  const q = filter.trim().toLowerCase();
  const shown = q ? all.filter((r) => r.path.toLowerCase().includes(q)) : all;

  const lookInside = async () => {
    if (!q) return;
    setBusy(true);
    try {
      setInside(await api.varSearch(filter.trim()));
    } catch (e) {
      notify(`查找失败：${(e as Error).message}`, "error");
    } finally {
      setBusy(false);
    }
  };

  if (!connected)
    return (
      <div className="panel-body">
        <h3>变量</h3>
        <p className="muted small">启动游戏后，这里列出存档里的全部变量，可以展开查看、直接修改。</p>
      </div>
    );

  return (
    <div className="panel-body">
      <h3>变量</h3>
      <input
        className="search-input"
        value={filter}
        placeholder="过滤变量名，回车在内部查找"
        title="例：money、lucy；回车会进到字典和对象里找，游戏里的中文（如「侍奉等级」）也可以"
        onChange={(e) => (setFilter(e.target.value), setInside(null))}
        onKeyDown={(e) => {
          if (e.key === "Enter") void lookInside();
          else if (e.key === "Escape") (setFilter(""), setInside(null));
        }}
      />

      {watch.length > 0 && (
        <>
          <h4 className="var-group">固定</h4>
          <div className="var-tree">
            {watch.map((p) => (
              <VarNode key={p} label={tail(p)} path={p} value={varValues[p]} pinnedRow />
            ))}
          </div>
        </>
      )}

      {busy && <p className="muted small">查找中…</p>}
      {inside && !busy && (
        <>
          <h4 className="var-group">
            内部找到 {inside.length >= 200 ? "200+" : inside.length} 个
          </h4>
          <div className="var-tree">
            {inside.slice(0, 100).map((r) => (
              <VarNode key={r.path} label={tail(r.path)} path={r.path} value={r} />
            ))}
          </div>
        </>
      )}

      <h4 className="var-group">
        存档变量 {q ? `${shown.length} / ${all.length}` : all.length} 个
      </h4>
      <div className="var-tree">
        {shown.map((r) => (
          <VarNode key={r.path} label={r.path} path={r.path} value={r} />
        ))}
      </div>
    </div>
  );
}
