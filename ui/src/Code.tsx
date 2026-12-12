// Ren'Py Python snippets (conditions, choice effects) with their variables
// live: hover a variable for its in-game value, click to copy its name (to
// paste into the watch search).

import type { ReactNode } from "react";
import { useStore } from "./store";

// Strings, numbers, dotted names, then any other single character.
const TOKEN = /(['"])(?:\\.|(?!\1)[^\\])*\1|\d[\w.]*|[A-Za-z_]\w*(?:\.[A-Za-z_]\w*)*|[\s\S]/g;
const NOT_VARS = new Set(
  (
    "and or not in is if else elif for while lambda None True False return def class pass break continue " +
    "import from as with try except finally raise global nonlocal del assert yield async await " +
    "len int str float bool min max abs any all sum set list dict tuple range sorted round renpy"
  ).split(" "),
);

export function VarToken({ text }: { text: string }) {
  const name = text.replace(/^store\./, "");
  const value = useStore((s) => s.varValues[name]);
  const connected = useStore((s) => s.status.connected);
  const fetchVars = useStore((s) => s.fetchVars);
  const notify = useStore((s) => s.notify);
  const tip = !connected ? "游戏未连接" : value === undefined ? "…" : value === null ? "未定义" : value.repr;
  return (
    <span
      className="var-token"
      onMouseEnter={() => void fetchVars([name])}
      onClick={() =>
        navigator.clipboard.writeText(name).then(
          () => notify(`已复制变量名 ${name}`),
          () => notify("复制失败", "error"),
        )
      }
    >
      {text}
      <span className="var-tip">
        <code>{tip}</code>
        <span className="muted small">点击复制变量名</span>
      </span>
    </span>
  );
}

export function Code({ text, className }: { text: string; className?: string }) {
  const parts: ReactNode[] = [];
  let plain = "";
  for (const m of text.matchAll(TOKEN)) {
    const tok = m[0];
    const after = text.slice(m.index! + tok.length).trimStart();
    const keyword = after.startsWith("=") && !after.startsWith("=="); // f(x, left=True)
    const isVar = /^[A-Za-z_]/.test(tok) && !NOT_VARS.has(tok.split(".")[0]) && !after.startsWith("(") && !keyword;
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
