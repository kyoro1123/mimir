// The left panel: its tabs on top, then the open one. Both stay mounted, only
// hidden, so switching or collapsing keeps where each was (the list's place, a
// filter, rows opened); a hidden variables panel asks the game nothing.

import { Braces, GalleryVertical, type LucideIcon } from "lucide-react";
import { useT, type Key } from "./i18n";
import { ScenesPanel } from "./Scenes";
import { useStore, type Panel } from "./store";
import { VarsPanel } from "./Vars";

const TABS: { id: Panel; icon: LucideIcon; title: Key }[] = [
  { id: "scenes", icon: GalleryVertical, title: "panel.scenes" },
  { id: "vars", icon: Braces, title: "panel.vars" },
];

/** Fixed, like the drawer: the CSS matches. */
export const PANEL_WIDTH = 380;

export function SidePanel() {
  const t = useT();
  const panel = useStore((s) => s.panel);
  const lastPanel = useStore((s) => s.lastPanel);
  const setPanel = useStore((s) => s.setPanel);
  const tab = panel ?? lastPanel;
  return (
    <aside className={`panel glass ${panel ? "" : "closed"}`}>
      <div className="segmented panel-tabs">
        {TABS.map((p) => (
          <button key={p.id} className={tab === p.id ? "active" : ""} onClick={() => setPanel(p.id)}>
            <p.icon size={14} />
            {t(p.title)}
          </button>
        ))}
      </div>
      <div className="panel-pages">
        <div className={`panel-page ${tab === "scenes" ? "" : "away"}`}>
          <ScenesPanel />
        </div>
        <div className={`panel-page ${tab === "vars" ? "" : "away"}`}>
          <VarsPanel awake={panel === "vars"} />
        </div>
      </div>
    </aside>
  );
}
