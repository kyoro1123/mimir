// Layout: top bar (game, browsing, status, game actions; the title bar on desktop); a left rail that
// opens the favorites or variables panel; the canvas, with its own view tools;
// the selected node's details on the right.

import { useEffect, useState, type PointerEvent as ReactPointerEvent } from "react";
import { ReactFlowProvider } from "@xyflow/react";
import { api, connectLive } from "./api";
import { desktop, WindowControls } from "./desktop";
import { Drawer } from "./Drawer";
import { FavoritesPanel } from "./Favorites";
import { Flow } from "./Flow";
import { AddGame, GameMenu } from "./Games";
import { LocalFlow } from "./LocalFlow";
import { NodeNav } from "./NodeSearch";
import { useStore, type Panel } from "./store";
import { VarsPanel } from "./Vars";

function TopBar() {
  const build = useStore((s) => s.build);
  const status = useStore((s) => s.status);
  const live = useStore((s) => s.live);
  const nodes = useStore((s) => s.nodes);
  const positions = useStore((s) => s.positions);
  const notify = useStore((s) => s.notify);
  const setUnlock = useStore((s) => s.setUnlock);

  const cur = status.current ? nodes[status.current] : null;
  const dot = !live ? "off" : status.connected ? (status.status === "exporting" ? "busy" : "on") : "off";
  const text = !live
    ? "与 Mimir 断开，重连中…"
    : status.connected
      ? status.status === "exporting"
        ? "正在导出剧情…"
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
        {build?.version && <span className="muted">v{build.version}</span>}
      </div>
      {positions && <NodeNav />}
      <div className="status" data-tauri-drag-region>
        <span className={`dot ${dot}`} />
        <span className="status-text" data-tauri-drag-region>
          {text}
        </span>
        {status.tainted && status.connected && (
          <span className="warn" title="当前状态来自直接跳转或改过变量，可能和正常游玩不一样">状态不精确</span>
        )}
      </div>
      <div className="actions">
        {status.game && (
          <button
            className={status.unlock ? "active" : ""}
            onClick={() => setUnlock(!status.unlock)}
            title={
              "打开后，剧情菜单里不满足条件的选项也能选，前面标 »（不写进存档）。\n" +
              "只管菜单选项：小游戏、自定义界面上的按钮不受影响，要在左侧变量面板里改数值。"
            }
          >
            {status.unlock ? "🔓 菜单选项已解锁" : "🔒 解锁菜单选项"}
          </button>
        )}
        {status.game && !status.connected && (
          <button
            onClick={() =>
              api.launch().then(
                (r) => notify(`已启动 ${r.exe}`),
                (e) => notify(`启动失败：${e.message}`, "error"),
              )
            }
          >
            启动游戏
          </button>
        )}
      </div>
      {desktop && <WindowControls />}
    </header>
  );
}

const PANELS: { id: Panel; icon: string; title: string }[] = [
  { id: "favorites", icon: "★", title: "收藏" },
  { id: "vars", icon: "{x}", title: "变量" },
];

/** VS Code-style activity rail: pick a panel; the open one again collapses it. */
function Rail() {
  const panel = useStore((s) => s.panel);
  const setPanel = useStore((s) => s.setPanel);
  return (
    <nav className="rail">
      {PANELS.map((p) => (
        <button
          key={p.id}
          className={panel === p.id ? "active" : ""}
          onClick={() => setPanel(panel === p.id ? null : p.id)}
          title={p.title}
        >
          {p.icon}
        </button>
      ))}
    </nav>
  );
}

/** What the canvas shows, and where it looks. */
function CanvasTools() {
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
    <div className="canvas-tools">
      <div className="segmented">
        <button className={view === "global" ? "active" : ""} onClick={() => setView("global")}>
          全局
        </button>
        <button className={view === "local" ? "active" : ""} onClick={() => setView("local")}>
          局部
        </button>
      </div>
      {view === "local" && (
        <label className="small">
          前后
          <select value={depth} onChange={(e) => setDepth(Number(e.target.value))}>
            {[1, 2, 3].map((d) => (
              <option key={d} value={d}>
                {d}
              </option>
            ))}
          </select>
          层
        </label>
      )}
      <button
        className={follow ? "active" : ""}
        disabled={!current}
        onClick={() => {
          setFollow(true);
          if (current) {
            // In the local view the current node becomes the center.
            if (view === "local") select(null);
            focus(current);
          }
        }}
        title="定位当前节点并跟随游戏"
      >
        ◎ 定位当前
      </button>
    </div>
  );
}

function Toast() {
  const toast = useStore((s) => s.toast);
  if (!toast) return null;
  return <div className={`toast ${toast.level}`}>{toast.text}</div>;
}

export function App() {
  const load = useStore((s) => s.load);
  const onLive = useStore((s) => s.onLive);
  const setLive = useStore((s) => s.setLive);
  const loading = useStore((s) => s.loading);
  const positions = useStore((s) => s.positions);
  const status = useStore((s) => s.status);
  const loadLibrary = useStore((s) => s.loadLibrary);
  const view = useStore((s) => s.view);
  const panel = useStore((s) => s.panel);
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

  useEffect(() => {
    void load();
    void loadLibrary();
    return connectLive(onLive, setLive);
  }, [load, loadLibrary, onLive, setLive]);

  return (
    <div className="app">
      <TopBar />
      <main className="main">
        <ReactFlowProvider>
          {positions ? (
            <>
              <Rail />
              {panel && (
                <>
                  <aside className="panel" style={{ width: panelWidth }}>
                    {panel === "favorites" ? <FavoritesPanel /> : <VarsPanel />}
                  </aside>
                  <div className="panel-resize" onPointerDown={resizePanel} title="拖动调整宽度" />
                </>
              )}
              <div className="canvas">
                {view === "global" ? <Flow /> : <LocalFlow />}
                <CanvasTools />
              </div>
            </>
          ) : (
            <div className="empty">
              {loading ? (
                "加载中…"
              ) : !status.game ? (
                <div className="welcome">
                  <h2>添加一个 Ren'Py 游戏</h2>
                  <p className="muted">
                    选择游戏文件夹（含 game 目录的那一层）。Mimir 会往 game 目录里放一个小 Agent，
                    启动游戏后自动导出剧情结构；从游戏库移除时会一并清理。
                  </p>
                  <AddGame />
                </div>
              ) : status.connected ? (
                "正在从游戏导出剧情结构…"
              ) : (
                "还没有这个游戏的数据：点右上角「启动游戏」（Agent 会自动导出）"
              )}
            </div>
          )}
        </ReactFlowProvider>
        <Drawer />
      </main>
      <Toast />
    </div>
  );
}
