// How to read the map: a "?" in the top bar opens what the colours, icons and
// lines mean, and what the mouse does where nothing on screen says so.

import { CircleHelp, Clapperboard, Flag, MessageSquare, Repeat, Split, type LucideIcon } from "lucide-react";
import { usePopover } from "./hooks";
import { useT, type Key } from "./i18n";

/** A small card in the canvas's colours: amber, blue, faded. */
const CARDS: [string, Key][] = [
  ["current", "help.current"],
  ["selected", "help.selected"],
  ["unplayed", "help.unplayed"],
];
/** The icons a card shows (NodeCard.tsx). */
const ICONS: [LucideIcon, Key][] = [
  [MessageSquare, "help.iconLines"],
  [Split, "help.iconChoices"],
  [Repeat, "help.iconLoop"],
  [Flag, "help.iconStart"],
  [Clapperboard, "help.iconMovie"],
];
/** A stretch of line, drawn as the canvas draws that kind (styles.css, .e-*). */
const LINES: [string, Key][] = [
  ["choice", "help.choice"],
  ["condition", "help.condition"],
  ["dynamic", "help.code"],
  ["learned", "help.learned"],
];
/** What the mouse does, and what comes of it. */
const MOUSE: [Key, Key][] = [
  ["help.click", "help.clickDo"],
  ["help.doubleClick", "help.doubleClickDo"],
  ["help.clickLine", "help.clickLineDo"],
  ["help.clickEmpty", "help.clickEmptyDo"],
  ["help.sideButtons", "help.sideButtonsDo"],
  ["help.pan", "help.panDo"],
];

export function Help() {
  const t = useT();
  const { open, setOpen, ref } = usePopover<HTMLDivElement>();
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
          <h4>{t("help.icons")}</h4>
          {ICONS.map(([Icon, label]) => (
            <div key={label} className="help-row">
              <span className="help-mark">
                <Icon size={13} />
              </span>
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
          <dl className="help-mouse">
            {MOUSE.map(([action, result]) => (
              <div key={action}>
                <dt>{t(action)}</dt>
                <dd>{t(result)}</dd>
              </div>
            ))}
          </dl>
        </div>
      )}
    </div>
  );
}
