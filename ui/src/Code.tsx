// Ren'Py Python snippets (conditions, choice effects) with their variables
// live: hover a variable for its in-game value, click to copy its name (to
// paste into the watch search).

import { useState, type ReactNode } from "react";
import { useStore } from "./store";

// Strings, numbers, dotted names, then any other single character.
const TOKEN =
  /(['"])(?:\\.|(?!\1)[^\\])*\1|\d[\w.]*|[A-Za-z_]\w*(?:\.[A-Za-z_]\w*)*|[\s\S]/g;
const NOT_VARS = new Set(
  (
    "and or not in is if else elif for while lambda None True False return def class pass break continue " +
    "import from as with try except finally raise global nonlocal del assert yield async await " +
    "len int str float bool min max abs any all sum set list dict tuple range sorted round renpy"
  ).split(" "),
);

/** A variable in a condition: hover shows its value now; click pins it in the variables panel. */
export function VarToken({ text }: { text: string }) {
  const name = text.replace(/^store\./, "");
  const value = useStore((s) => s.varValues[name]);
  const connected = useStore((s) => s.status.connected);
  const pinned = useStore((s) => s.watch.includes(name));
  const fetchVars = useStore((s) => s.fetchVars);
  const toggleWatch = useStore((s) => s.toggleWatch);
  const setPanel = useStore((s) => s.setPanel);
  const [at, setAt] = useState<{ left: number; top: number } | null>(null);
  const tip = !connected
    ? "游戏未连接"
    : value === undefined
      ? "…"
      : value === null
        ? "未定义"
        : value.repr;
  return (
    <span
      className="var-token"
      onMouseEnter={(e) => {
        // Fixed, kept inside the window: the scrolling panel would clip it.
        const r = e.currentTarget.getBoundingClientRect();
        setAt({
          left: Math.max(8, Math.min(r.left, window.innerWidth - 316)),
          top: r.bottom + 4,
        });
        void fetchVars([name]);
      }}
      onMouseLeave={() => setAt(null)}
      onClick={() => {
        if (!pinned) toggleWatch(name);
        setPanel("watch");
      }}
    >
      {text}
      {at && (
        <span className="var-tip" style={at}>
          <code>{tip}</code>
          {value?.saved === false && (
            <span className="muted small">临时值：不在存档里，读档后重置</span>
          )}
          <span className="muted small">
            {pinned ? "点击在变量面板中查看" : "点击固定到变量面板，在那里修改"}
          </span>
        </span>
      )}
    </span>
  );
}

export function Code({
  text,
  className,
}: {
  text: string;
  className?: string;
}) {
  const parts: ReactNode[] = [];
  let plain = "";
  for (const m of text.matchAll(TOKEN)) {
    const tok = m[0];
    const after = text.slice(m.index! + tok.length).trimStart();
    const keyword = after.startsWith("=") && !after.startsWith("=="); // f(x, left=True)
    const isVar =
      /^[A-Za-z_]/.test(tok) &&
      !NOT_VARS.has(tok.split(".")[0]) &&
      !after.startsWith("(") &&
      !keyword;
    if (!isVar) {
      plain += tok;
      continue;
    }
    if (plain) parts.push(plain);
    plain = "";
    parts.push(<VarToken key={m.index} text={tok} />);
  }
  if (plain) parts.push(plain);
  return <code className={className}>{parts}</code>;
}
