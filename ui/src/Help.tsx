// How to read the map: a "?" in the top bar opens what the colours and lines
// mean, and what the mouse does where nothing on screen says so.

import { CircleHelp } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useT, type Key } from "./i18n";

/** A small card in the canvas's colours: amber, blue, faded. */
const CARDS: [string, Key][] = [
  ["current", "help.current"],
  ["selected", "help.selected"],
  ["unplayed", "help.unplayed"],
];
/** A stretch of line, drawn as the canvas draws that kind (styles.css, .e-*). */
const LINES: [string, Key][] = [
  ["choice", "help.choice"],
  ["condition", "help.condition"],
  ["dynamic", "help.code"],
  ["learned", "help.learned"],
];
const MOUSE: Key[] = ["help.click", "help.doubleClick", "help.clickLine", "help.sideButtons", "help.pan"];

export function Help() {
  const t = useT();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: PointerEvent) => !ref.current!.contains(e.target as Node) && setOpen(false);
    document.addEventListener("pointerdown", close);
    return () => document.removeEventListener("pointerdown", close);
  }, [open]);
  return (
    <div className="help" ref={ref}>
      <button className={`icon ${open ? "active" : ""}`} onClick={() => setOpen((o) => !o)} data-tip={t("help")}>
        <CircleHelp size={14} />
      </button>
      {open && (
        <div className="help-card">
          <h4>{t("help.colors")}</h4>
          {CARDS.map(([kind, label]) => (
            <div key={kind} className="help-row">
              <span className={`sw-card ${kind}`} />
              {t(label)}
            </div>
          ))}
          <h4>{t("help.lines")}</h4>
          {LINES.map(([kind, label]) => (
            <div key={kind} className={`help-row e-${kind}`}>
              <svg width="32" height="8" className="react-flow__edge">
                <path className="react-flow__edge-path" d="M2 4 H30" />
              </svg>
              {t(label)}
            </div>
          ))}
          <h4>{t("help.mouse")}</h4>
          {MOUSE.map((k) => (
            <div key={k} className="help-row">
              {t(k)}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
