// Ren'Py Python snippets (conditions, choice effects) with their variables
// live: hover a variable for its in-game value, click to pin it in the
// variables panel, where it is changed.

import { type ReactNode, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { NOT_VARS } from "./core/impact";
import { useStore } from "./store";
import { useT } from "./i18n";
import { usePlace } from "./place";

// Strings, numbers, dotted names, then any other single character.
const TOKEN = /(['"])(?:\\.|(?!\1)[^\\])*\1|\d[\w.]*|[A-Za-z_]\w*(?:\.[A-Za-z_]\w*)*|[\s\S]/g;

/** A variable in a condition: hover shows its value now; click pins it in the variables panel. */
function VarToken({ text }: { text: string }) {
  const t = useT();
  const name = text.replace(/^store\./, "");
  const value = useStore((s) => s.varValues[name]);
  const connected = useStore((s) => s.status.connected);
  const pinned = useStore((s) => s.pins.includes(name));
  const fetchVars = useStore((s) => s.fetchVars);
  const togglePin = useStore((s) => s.togglePin);
  const setPanel = useStore((s) => s.setPanel);
  const [at, setAt] = useState<DOMRect | null>(null);
  const box = useRef<HTMLSpanElement>(null);
  usePlace(box, at, "below");
  const tip = !connected ? t("vars.notConnected") : value === undefined ? "…" : value === null ? t("vars.undefined") : value.repr;
  return (
    <span
      className="var-token"
      onMouseEnter={(e) => {
        // Fixed, kept inside the window: the scrolling panel would clip it.
        setAt(e.currentTarget.getBoundingClientRect());
        void fetchVars([name]);
      }}
      onMouseLeave={() => setAt(null)}
      onClick={() => {
        if (!pinned) togglePin(name);
        setPanel("vars");
      }}
    >
      {text}
      {at &&
        // On the page itself: a glass panel would be its frame of reference and misplace it.
        createPortal(
          <span ref={box} className="var-tip" style={{ visibility: "hidden" }}>
            <code>{tip}</code>
            {value?.saved === false && <span className="muted">{t("vars.temporaryNote")}</span>}
          </span>,
          document.body,
        )}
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
    // `store.x` is `x`; `persistent.x` is a variable too (the panel shows it).
    const root = tok.replace(/^store\./, "").split(".")[0];
    const named = root === "persistent" || !NOT_VARS.has(root);
    const isVar = /^[A-Za-z_]/.test(tok) && named && !after.startsWith("(") && !keyword;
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
