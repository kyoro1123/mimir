// The top bar, which is also the window's title bar: the game and its version,
// browsing (back, forward, search), where the game is, and the game's actions.

import { Languages, Lock, LockOpen, Play } from "lucide-react";
import { api, type Status } from "./api";
import { WindowControls } from "./desktop";
import { GameMenu } from "./Games";
import { Help } from "./Help";
import { useLang, useT } from "./i18n";
import { NodeNav } from "./NodeSearch";
import { useStore } from "./store";

/** Where things stand with the game, which the status line and its tip both say. */
function phaseOf(s: Status) {
  if (!s.connected) return s.game ? "waiting" : "noGame";
  if (s.status === "exporting") return "reading";
  return s.mainMenu ? "mainMenu" : "connected";
}

export function TopBar() {
  const t = useT();
  const lang = useLang((s) => s.lang);
  const setLang = useLang((s) => s.setLang);
  const version = useStore((s) => s.version);
  const status = useStore((s) => s.status);
  const here = useStore((s) => (s.status.current ? s.nodes[s.status.current]?.title : undefined));
  const positions = useStore((s) => s.positions);
  const setUnlock = useStore((s) => s.setUnlock);

  const phase = phaseOf(status);
  const dot = phase === "reading" ? "busy" : status.connected ? "on" : "off";
  // Playing: the scene's name says it best.
  const text = phase === "connected" && here ? here : t(`status.${phase}`);
  const tip = t(phase === "mainMenu" ? "status.tip.connected" : `status.tip.${phase}`);

  return (
    <header className="topbar" data-tauri-drag-region>
      <div className="brand" data-tauri-drag-region>
        Mimir
      </div>
      <div className="game">
        <GameMenu />
        {version && <span className="muted">{/^\d/.test(version) ? "v" : ""}{version}</span>}
      </div>
      {positions && <NodeNav />}
      <div className="status" data-tauri-drag-region data-tip={tip}>
        <span className={`dot ${dot}`} />
        <span className="status-text" data-tauri-drag-region>
          {text}
        </span>
      </div>
      <div className="actions">
        {status.game && (
          <button
            className={status.unlock ? "active" : ""}
            onClick={() => setUnlock(!status.unlock)}
            data-tip={t(status.unlock ? "unlock.on" : "unlock.off")}
          >
            {status.unlock ? <LockOpen size={14} /> : <Lock size={14} />}
          </button>
        )}
        {status.game && !status.connected && <LaunchButton />}
        <Help />
        <button className="icon" onClick={() => setLang(lang === "zh" ? "en" : "zh")} data-tip={t("lang.other")}>
          <Languages size={14} />
        </button>
      </div>
      <WindowControls />
    </header>
  );
}

export function LaunchButton() {
  const t = useT();
  const notify = useStore((s) => s.notify);
  return (
    <button
      className="primary"
      onClick={() => api.launch().catch((e) => notify(t("launch.failed", { error: e.message }), "error"))}
    >
      <Play size={14} />
      {t("launch")}
    </button>
  );
}
