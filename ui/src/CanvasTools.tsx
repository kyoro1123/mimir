// The canvas's own tools, floating beside the left panel: the panel, the view,
// the order of the scenes, how far around one scene, and back to the game.

import { ChevronDown, FileText, Focus, ListTree, LocateFixed, MapIcon, PanelLeftClose, PanelLeftOpen, Tags, type LucideIcon } from "lucide-react";
import { ORDERS, type Order } from "./core/order";
import { usePopover } from "./hooks";
import { useT, type Key } from "./i18n";
import { shownOrder, useStore } from "./store";

/** How each order (core/order.ts) shows: one choice for the canvases and the scenes panel. */
const ORDER_UI: Record<Order, { icon: LucideIcon; name: Key; hint: Key }> = {
  story: { icon: ListTree, name: "order.story", hint: "order.story.hint" },
  names: { icon: Tags, name: "order.names", hint: "order.names.hint" },
  script: { icon: FileText, name: "order.script", hint: "order.script.hint" },
};

/** The order, named on its button; the menu says what each one does. */
function OrderMenu() {
  const t = useT();
  const order = useStore(shownOrder);
  const setOrder = useStore((s) => s.setOrder);
  const hasNames = useStore((s) => s.names !== null);
  const relayout = useStore((s) => s.relayout);
  const { open, setOpen, ref } = usePopover<HTMLDivElement>();
  const shown = ORDER_UI[order];
  return (
    <div className="order-menu" ref={ref}>
      <button className={relayout ? "busy" : ""} onClick={() => setOpen((o) => !o)}>
        <shown.icon size={14} />
        {t(shown.name)}
        <ChevronDown size={12} />
      </button>
      {open && (
        <div className="menu">
          {ORDERS.filter((o) => o !== "names" || hasNames).map((o) => {
            const { icon: Icon, name, hint } = ORDER_UI[o];
            return (
              <button
                key={o}
                className={o === order ? "active" : ""}
                onClick={() => {
                  setOpen(false);
                  setOrder(o);
                }}
              >
                <Icon size={16} />
                <span className="menu-text">
                  {t(name)}
                  <span className="muted">{t(hint)}</span>
                </span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

export function CanvasTools() {
  const t = useT();
  const left = useStore((s) => s.insets.left);
  const view = useStore((s) => s.view);
  const setView = useStore((s) => s.setView);
  const depth = useStore((s) => s.depth);
  const setDepth = useStore((s) => s.setDepth);
  const current = useStore((s) => s.status.current);
  const follow = useStore((s) => s.follow);
  const followGame = useStore((s) => s.followGame);
  const panel = useStore((s) => s.panel);
  const lastPanel = useStore((s) => s.lastPanel);
  const setPanel = useStore((s) => s.setPanel);
  return (
    <div className="canvas-tools glass" style={{ left: left + 8 }}>
      <button onClick={() => setPanel(panel ? null : lastPanel)} data-tip={t(panel ? "panel.hide" : "panel.show")}>
        {panel ? <PanelLeftClose size={14} /> : <PanelLeftOpen size={14} />}
      </button>
      <div className="segmented">
        <button className={view === "global" ? "active" : ""} onClick={() => setView("global")} data-tip={t("view.global")}>
          <MapIcon size={14} />
        </button>
        <button className={view === "local" ? "active" : ""} onClick={() => setView("local")} data-tip={t("view.local")}>
          <Focus size={14} />
        </button>
      </div>
      <OrderMenu />
      {view === "local" && (
        <div className="segmented" data-tip={t("view.depth")}>
          {[1, 2, 3].map((d) => (
            <button key={d} className={depth === d ? "active" : ""} onClick={() => setDepth(d)}>
              {d}
            </button>
          ))}
        </div>
      )}
      {current && (
        <button className={follow ? "active" : ""} onClick={followGame} data-tip={t(follow ? "follow.on" : "follow.off")}>
          <LocateFixed size={14} />
        </button>
      )}
    </div>
  );
}
