// Layout: top bar (game, browsing, status, game actions; the title bar on desktop); a left rail that
// opens the favorites or variables panel; the canvas, with its own view tools;
// the selected node's details on the right.

import { useEffect, useState, type PointerEvent as ReactPointerEvent } from "react";
import { ReactFlowProvider } from "@xyflow/react";
import { Braces, LocateFixed, Lock, LockOpen, Play, Star, type LucideIcon } from "lucide-react";
import { api } from "./api";
import { desktop, WindowControls } from "./desktop";
import { Drawer } from "./Drawer";
import { FavoritesPanel } from "./Favorites";
import { Flow } from "./Flow";
import { AddGame, GameMenu } from "./Games";
import { LocalFlow } from "./LocalFlow";
import { NodeNav } from "./NodeSearch";
import { Tips } from "./Tips";
import { useStore, type Panel } from "./store";
import { VarsPanel } from "./Vars";

function TopBar() {
  const build = useStore((s) => s.build);
  const status = useStore((s) => s.status);
  const nodes = useStore((s) => s.nodes);
  const positions = useStore((s) => s.positions);
  const notify = useStore((s) => s.notify);
  const setUnlock = useStore((s) => s.setUnlock);

  const cur = status.current ? nodes[status.current] : null;
  const dot = status.connected ? (status.status === "exporting" ? "busy" : "on") : "off";
  const text = status.connected
    ? status.status === "exporting"
      ? "正在读取剧情…"
      : status.main_menu
        ? "主菜单"
        : cur
          ? cur.title
          : "已连接"
    : status.game
      ? "等待游戏启动"
      : "未选择游戏";

  return (
    <header className="topbar" data-tauri-drag-region>
      <div className="brand" data-tauri-drag-region>
        Mimir
      </div>
      <div className="game">
        <GameMenu />
        {build?.version && <span className="muted">{/^\d/.test(build.version) ? "v" : ""}{build.version}</span>}
      </div>
      {positions && <NodeNav />}
      <div className="status" data-tauri-drag-region>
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
            data-tip="剧情菜单里锁住的选项也能选"
          >
            {status.unlock ? <LockOpen size={14} /> : <Lock size={14} />}
            {status.unlock ? "选项已解锁" : "解锁选项"}
          </button>
        )}
        {status.game && !status.connected && (
          <button
            className="primary"
            onClick={() =>
              api.launch().catch((e) => notify(`启动失败：${e.message}`, "error"))
            }
          >
            <Play size={14} />
            启动游戏
          </button>
        )}
      </div>
      {desktop && <WindowControls />}
    </header>
  );
}

const PANELS: { id: Panel; icon: LucideIcon; title: string }[] = [
  { id: "favorites", icon: Star, title: "收藏" },
  { id: "vars", icon: Braces, title: "变量" },
];

/** VS Code-style activity rail: pick a panel; the open one again collapses it. */
function Rail() {
  const panel = useStore((s) => s.panel);
  const setPanel = useStore((s) => s.setPanel);
  return (
    <nav className="rail glass">
      {PANELS.map((p) => (
        <button
          key={p.id}
          className={panel === p.id ? "active" : ""}
          onClick={() => setPanel(panel === p.id ? null : p.id)}
          data-tip={p.title}
        >
          <p.icon size={18} />
        </button>
      ))}
    </nav>
  );
}

/** What the canvas shows, and where it looks. Floats beside the left panel. */
function CanvasTools() {
  const left = useStore((s) => s.insets.left);
  const view = useStore((s) => s.view);
  const setView = useStore((s) => s.setView);
  const depth = useStore((s) => s.depth);
  const setDepth = useStore((s) => s.setDepth);
  const current = useStore((s) => s.status.current);
  const follow = useStore((s) => s.follow);
  const setFollow = useStore((s) => s.setFollow);
  const select = useStore((s) => s.select);
  const focus = useStore((s) => s.focus);
  return (
    <div className="canvas-tools glass" style={{ left: left + 8 }}>
      <div className="segmented">
        <button className={view === "global" ? "active" : ""} onClick={() => setView("global")}>
          全局
        </button>
        <button className={view === "local" ? "active" : ""} onClick={() => setView("local")}>
          局部
        </button>
      </div>
      {view === "local" && (
        <div className="segmented" data-tip="前后几层">
          {[1, 2, 3].map((d) => (
            <button key={d} className={depth === d ? "active" : ""} onClick={() => setDepth(d)}>
              {d} 层
            </button>
          ))}
        </div>
      )}
      {current && (
        <button
          className={follow ? "active" : ""}
          onClick={() => {
            setFollow(true);
            // In the local view the current node becomes the center.
            if (view === "local") select(null);
            focus(current);
          }}
          data-tip={follow ? "正在跟随游戏" : "回到游戏所在的位置并跟随"}
        >
          <LocateFixed size={14} />
          当前
        </button>
      )}
    </div>
  );
}

/** Widths of the floating rail (with its margin) and details panel; the CSS matches. */
const RAIL = 60;
const DRAWER = 380;

function Toast() {
  const toast = useStore((s) => s.toast);
  if (!toast) return null;
  return <div className={`toast ${toast.level}`}>{toast.text}</div>;
}

export function App() {
  const load = useStore((s) => s.load);
  const onLive = useStore((s) => s.onLive);
  const loading = useStore((s) => s.loading);
  const positions = useStore((s) => s.positions);
  const status = useStore((s) => s.status);
  const loadLibrary = useStore((s) => s.loadLibrary);
  const view = useStore((s) => s.view);
  const panel = useStore((s) => s.panel);
  const drawerOpen = useStore((s) => s.selected !== null && s.nodes[s.selected] !== undefined);
  const setInsets = useStore((s) => s.setInsets);
  const [panelWidth, setPanelWidth] = useState(() => Number(localStorage.getItem("mimir.panelWidth")) || 320);

  // Drag the panel's edge: a wide variables table reads better.
  const resizePanel = (e: ReactPointerEvent) => {
    const x0 = e.clientX;
    const w0 = panelWidth;
    let w = w0;
    const move = (m: PointerEvent) => setPanelWidth((w = Math.min(720, Math.max(240, w0 + m.clientX - x0))));
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      localStorage.setItem("mimir.panelWidth", String(w));
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };

  // The panels float over the canvas: tell it what they cover, so it centers in the clear part.
  useEffect(() => {
    setInsets({ left: positions ? RAIL + (panel ? panelWidth + 8 : 0) : 0, right: drawerOpen ? DRAWER + 8 : 0 });
  }, [positions, panel, panelWidth, drawerOpen, setInsets]);

  useEffect(() => {
    void load();
    void loadLibrary();
    return api.subscribe(onLive);
  }, [load, loadLibrary, onLive]);

  return (
    <div className="app">
      <TopBar />
      <main className="main">
        <ReactFlowProvider>
          {positions ? (
            <>
              <div className="canvas">{view === "global" ? <Flow /> : <LocalFlow />}</div>
              <Rail />
              {panel && (
                <aside className="panel glass" style={{ width: panelWidth }}>
                  {panel === "favorites" ? <FavoritesPanel /> : <VarsPanel />}
                  <div className="panel-resize" onPointerDown={resizePanel} />
                </aside>
              )}
              <CanvasTools />
            </>
          ) : (
            <div className="empty">
              {loading ? (
                "加载中…"
              ) : !status.game ? (
                <div className="welcome">
                  <h2>添加一个 Ren'Py 游戏</h2>
                  <p className="muted">选择游戏所在的文件夹。</p>
                  <AddGame />
                </div>
              ) : status.connected ? (
                "正在读取剧情…"
              ) : (
                "启动游戏后会读取剧情"
              )}
            </div>
          )}
        </ReactFlowProvider>
        <Drawer />
      </main>
      <Toast />
      <Tips />
    </div>
  );
}
