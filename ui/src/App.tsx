// The window: the top bar; under it the canvas, with the left panel, the
// canvas's tools and the details (the drawer) floating over it; until a story
// is read, what to do next instead.

import { useEffect } from "react";
import { ReactFlowProvider } from "@xyflow/react";
import { api } from "./api";
import { CanvasTools } from "./CanvasTools";
import { Drawer } from "./Drawer";
import { Flow } from "./Flow";
import { AddGame } from "./Games";
import { useLang, useT } from "./i18n";
import { LocalFlow } from "./LocalFlow";
import { JumpNote, Toast } from "./Overlays";
import { PANEL_WIDTH, SidePanel } from "./SidePanel";
import { useStore } from "./store";
import { Tips } from "./Tips";
import { LaunchButton, TopBar } from "./TopBar";

/** Fixed, like the left panel: the CSS matches. */
const DRAWER_WIDTH = 380;

/** Until there is a story to draw: what is happening, or what to do. */
function NoStory() {
  const t = useT();
  const loading = useStore((s) => s.loading);
  const status = useStore((s) => s.status);
  if (loading) return <div className="loading">{t("app.loading")}</div>;
  if (!status.game)
    return (
      <div className="welcome">
        <h2>{t("welcome.title")}</h2>
        <p className="muted">{t("welcome.hint")}</p>
        <AddGame />
      </div>
    );
  if (status.connected)
    return (
      <div className="loading">
        {t("status.reading")}
        <span className="small">{t("app.readingSlow")}</span>
      </div>
    );
  return (
    <div className="welcome">
      <p>{t("app.readAfterLaunch")}</p>
      <div>
        <LaunchButton />
      </div>
      <p className="muted small">{t("app.alreadyRunning")}</p>
    </div>
  );
}

export function App() {
  const lang = useLang((s) => s.lang);
  const load = useStore((s) => s.load);
  const loadLibrary = useStore((s) => s.loadLibrary);
  const onLive = useStore((s) => s.onLive);
  const positions = useStore((s) => s.positions);
  const game = useStore((s) => s.status.game?.root);
  const view = useStore((s) => s.view);
  const panel = useStore((s) => s.panel);
  const setInsets = useStore((s) => s.setInsets);

  useEffect(() => void (document.documentElement.lang = lang === "zh" ? "zh-CN" : "en"), [lang]);

  useEffect(() => {
    void load();
    void loadLibrary();
    return api.subscribe(onLive);
  }, [load, loadLibrary, onLive]);

  // The panels float over the canvas: tell it what they cover, so it centers in the clear part.
  useEffect(() => {
    setInsets({ left: positions && panel ? PANEL_WIDTH + 16 : 0, right: positions ? DRAWER_WIDTH + 8 : 0 });
  }, [positions, panel, setInsets]);

  return (
    <div className="app">
      <TopBar />
      <main className="main">
        <ReactFlowProvider>
          {positions ? (
            <>
              <div className="canvas">{view === "global" ? <Flow /> : <LocalFlow />}</div>
              {/* Each game starts its panels afresh. */}
              <SidePanel key={game} />
              <CanvasTools />
            </>
          ) : (
            <div className="empty">
              <NoStory />
            </div>
          )}
        </ReactFlowProvider>
        {positions && <Drawer />}
      </main>
      <Toast />
      <JumpNote />
      <Tips />
    </div>
  );
}
