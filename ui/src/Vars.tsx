// Variables panel, laid out like MTool's: a two-column table of everything a
// save holds, name | value, edited in place. Text is edited as plain text,
// numbers step with ↑/↓ (Shift: ×10), a click flips a bool, and an edit is
// kept when the field loses focus, as in a spreadsheet. Lists, dicts and the
// game's objects open in place. Any value, at any depth, can be pinned on
// top; each pin is its own path, and rows holding pinned values are marked.
// Values refresh as the story moves; changed ones light up.

import { createContext, useContext, useEffect, useRef, useState } from "react";
import { ChevronDown, ChevronRight, Hourglass, Search, Star } from "lucide-react";
import { SectionHead, useFold } from "./Section";
import { api, type VarChild, type VarValue } from "./api";
import { useStore } from "./store";
import { useT } from "./i18n";

/** False while the panel is hidden: it keeps its state but asks the game nothing. */
const Awake = createContext(true);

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

const NUMBER = new Set(["int", "float", "long"]);
const TEXT = new Set(["str", "unicode"]);

/** The text of a Python string literal (its repr), without quotes or escapes. */
function unquote(repr: string): string {
  const q = repr[0];
  return repr
    .slice(1, -1)
    .replace(/\\(.)/g, (_m, c: string) => (c === "n" ? "\n" : c === "t" ? "\t" : c === q || c === "\\" ? c : "\\" + c));
}

/** How a value reads in the table, and whether it is edited in place. */
function show(v: VarValue): { text: string; kind: string; editable: boolean } {
  if (TEXT.has(v.type)) return { text: unquote(v.repr), kind: "text", editable: true };
  if (NUMBER.has(v.type)) return { text: v.repr, kind: "number", editable: true };
  if (v.type === "bool") return { text: v.repr, kind: "bool", editable: true };
  if (v.type === "NoneType") return { text: "None", kind: "none", editable: true };
  if (v.size > 0) return { text: `${v.type} · ${v.size}`, kind: "group", editable: false };
  if (v.repr.startsWith("<")) return { text: v.type, kind: "group", editable: false };
  return { text: v.repr, kind: "literal", editable: true }; // [], {}, (1, 2)...
}

function VarRow({
  label,
  path,
  value,
  level = 0,
}: {
  label: string;
  /** null: shown but not addressable (a set element). */
  path: string | null;
  /** undefined: not loaded yet; null: undefined in the game. */
  value: VarValue | null | undefined;
  level?: number;
}) {
  const t = useT();
  // The shared cache wins: it holds the newest value, whoever read or changed it.
  const known = useStore((s) => (path ? s.varValues[path] : undefined));
  if (known !== undefined) value = known;
  const mergeVars = useStore((s) => s.mergeVars);
  const pinned = useStore((s) => (path ? s.pins.includes(path) : false));
  const inside = useStore((s) => (path ? s.pins.filter((p) => isInside(p, path)).length : 0));
  const togglePin = useStore((s) => s.togglePin);
  const connected = useStore((s) => s.status.connected);
  const varTick = useStore((s) => s.varTick);
  const setVar = useStore((s) => s.setVar);
  const awake = useContext(Awake);
  const [open, setOpen] = useState(false);
  const [kids, setKids] = useState<VarChild[]>([]);
  const [draft, setDraft] = useState<string | null>(null);
  const changed = useChanged(value?.repr);
  const expandable = (value?.size ?? 0) > 0;

  useEffect(() => {
    if (!open || !path || !connected || !awake) return;
    let alive = true;
    api.varChildren(path).then(
      (k) => {
        if (!alive) return;
        setKids(k);
        mergeVars(Object.fromEntries(k.flatMap((c) => (c.path ? [[c.path, c]] : []))));
      },
      () => alive && setKids([]),
    );
    return () => {
      alive = false;
    };
  }, [open, path, connected, awake, varTick, mergeVars]);

  const s = value ? show(value) : null;
  const editable = connected && path !== null && !!s?.editable;

  const commit = () => {
    if (draft === null || !path || !s) return;
    setDraft(null);
    if (draft !== s.text) void setVar(path, s.kind === "text" ? JSON.stringify(draft) : draft);
  };

  let cell;
  if (draft !== null)
    cell = (
      <input
        className="var-input"
        autoFocus
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onFocus={(e) => e.target.select()}
        onKeyDown={(e) => {
          if (e.key === "Enter") commit();
          else if (e.key === "Escape") setDraft(null);
        }}
        onBlur={commit}
      />
    );
  else if (value === undefined) cell = <span className="var-value muted">…</span>;
  else if (value === null || !s) cell = <span className="var-value muted">{t("vars.undefined")}</span>;
  else if (s.kind === "bool" && editable)
    cell = (
      <button
        className={`var-bool ${s.text === "True" ? "on" : ""}`}
        onClick={() => void setVar(path!, s.text === "True" ? "False" : "True")}
        data-tip={t("vars.clickToToggle")}
      >
        {s.text}
      </button>
    );
  else
    cell = (
      <span
        className={`var-value ${s.kind} ${editable ? "editable" : ""}`}
        onClick={editable ? () => setDraft(s.text) : expandable ? () => setOpen((o) => !o) : undefined}
        data-tip={editable ? t("vars.clickToEdit") : undefined}
      >
        {s.text}
      </span>
    );

  return (
    <>
      <div className={`var-row ${changed ? "changed" : ""}`}>
        <span className="var-name" style={{ paddingLeft: level * 12 }}>
          <button className="twisty" disabled={!expandable} onClick={() => setOpen((o) => !o)}>
            {expandable && (open ? <ChevronDown size={12} /> : <ChevronRight size={12} />)}
          </button>
          <span className="var-label">{breakable(label)}</span>
          {value?.saved === false && (
            <span className="muted temp" data-tip={t("vars.temporary")}>
              <Hourglass size={12} />
            </span>
          )}
        </span>
        {cell}
        {path ? (
          <button
            className={`icon pin ${pinned ? "on" : inside ? "inside" : ""}`}
            onClick={() => togglePin(path)}
            data-tip={inside && !pinned ? t("vars.starredInside", { n: inside }) : undefined}
          >
            <Star size={12} fill={pinned ? "currentColor" : "none"} />
          </button>
        ) : (
          <span />
        )}
      </div>
      {open &&
        kids.map((k) => <VarRow key={k.label} label={k.label} path={k.path} value={k} level={level + 1} />)}
    </>
  );
}

/** Whether `path` lies inside `outer` (a dict entry, item or field of it, at any depth). */
function isInside(path: string, outer: string): boolean {
  return path.length > outer.length && path.startsWith(outer) && ".[".includes(path[outer.length]);
}

/** A path as a trail a player can read: `lucy › sexual_techniques › service › level`. */
/** A long name wraps where it reads best: after `_`, `.` or `›` (a fixed-width panel has no room to spare). */
function breakable(name: string) {
  return name.split(/(?<=[_.›])/).map((part, i) => (
    <span key={i}>
      {part}
      <wbr />
    </span>
  ));
}

function crumbs(path: string): string {
  const parts = (path.match(/^[A-Za-z_]\w*|\.[A-Za-z_]\w*|\[[^\]]+\]/g) ?? [path]).map((p) =>
    p.replace(/^\./, "").replace(/^\[\s*(['"]?)(.*)\1\s*\]$/, "$2"),
  );
  return (parts.length > 4 ? "… › " : "") + parts.slice(-4).join(" › ");
}

type Row = { path: string; value: VarValue | null | undefined };

function Group({ id, title, rows, label }: { id: string; title: string; rows: Row[]; label: (path: string) => string }) {
  const [open, toggle] = useFold(id);
  if (!rows.length) return null;
  return (
    <>
      <SectionHead title={title} n={rows.length} open={open} onToggle={toggle} />
      {open && (
        <div className="var-table">
          {rows.map((r) => (
            <VarRow key={r.path} label={label(r.path)} path={r.path} value={r.value} />
          ))}
        </div>
      )}
    </>
  );
}

const asRows = (list: (VarValue & { path: string })[]): Row[] => list.map((v) => ({ path: v.path, value: v }));

export function VarsPanel({ awake }: { awake: boolean }) {
  const t = useT();
  const pins = useStore((s) => s.pins);
  const varValues = useStore((s) => s.varValues);
  const varTick = useStore((s) => s.varTick);
  const connected = useStore((s) => s.status.connected);
  const fetchVars = useStore((s) => s.fetchVars);
  const mergeVars = useStore((s) => s.mergeVars);
  const notify = useStore((s) => s.notify);
  const [all, setAll] = useState<Row[]>([]);
  const [filter, setFilter] = useState("");
  const [found, setFound] = useState<Row[] | null>(null);
  const [busy, setBusy] = useState(false);

  // Pinned values and search results follow the story, like the list below.
  const foundKey = found?.map((r) => r.path).join("\n") ?? "";
  useEffect(() => {
    if (awake) void fetchVars([...pins, ...(foundKey ? foundKey.split("\n") : [])]);
  }, [awake, pins, foundKey, varTick, connected, fetchVars]);

  // The whole list follows the story too, a moment after it settles.
  // A read still on its way when a newer one starts is dropped: it would bring back older values.
  useEffect(() => {
    if (!connected) return setAll([]);
    if (!awake) return;
    let alive = true;
    const t = window.setTimeout(
      () =>
        api.varList().then(
          (l) => {
            if (!alive) return;
            setAll(asRows(l));
            mergeVars(Object.fromEntries(l.map((v) => [v.path, v])));
          },
          () => alive && setAll([]),
        ),
      400,
    );
    return () => {
      alive = false;
      window.clearTimeout(t);
    };
  }, [awake, connected, varTick, mergeVars]);

  const q = filter.trim().toLowerCase();
  const shown = q ? all.filter((r) => r.path.toLowerCase().includes(q)) : all;

  const lookInside = async () => {
    if (!q) return;
    setBusy(true);
    try {
      setFound(asRows(await api.varSearch(filter.trim())));
    } catch (e) {
      notify(t("vars.searchFailed", { error: (e as Error).message }), "error");
    } finally {
      setBusy(false);
    }
  };

  if (!connected)
    return (
      <div className="panel-body">
        <p className="muted">{t("vars.launchHint")}</p>
      </div>
    );

  const name = (p: string) => p.replace(/^persistent\./, "");
  return (
    <Awake.Provider value={awake}>
      <div className="panel-body">
        <input
          className="search-input"
          value={filter}
          placeholder={t("vars.filter")}
          onChange={(e) => (setFilter(e.target.value), setFound(null))}
          onKeyDown={(e) => {
            if (e.key === "Enter") void lookInside();
            else if (e.key === "Escape") (setFilter(""), setFound(null));
          }}
        />
        {q && !found && (
          <button className="link small look-inside" disabled={busy} onClick={() => void lookInside()}>
            <Search size={12} />
            {busy ? t("vars.searching") : t("vars.searchValues", { q: filter.trim() })}
          </button>
        )}

        <Group id="pins" title={t("scenes.favorites")} rows={pins.map((p) => ({ path: p, value: varValues[p] }))} label={crumbs} />
        {found && (
          <>
            <Group id="found" title={t("vars.found")} rows={found} label={crumbs} />
            {!found.length && <p className="muted">{t("vars.notFound")}</p>}
          </>
        )}
        <Group id="saved" title={t("vars.saved")} rows={shown.filter((r) => !r.path.startsWith("persistent."))} label={name} />
        <Group id="persistent" title={t("vars.persistent")} rows={shown.filter((r) => r.path.startsWith("persistent."))} label={name} />
        {q && !shown.length && !found && <p className="muted">{t("vars.noMatch")}</p>}
      </div>
    </Awake.Provider>
  );
}
