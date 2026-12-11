import { useEffect } from "react";
import { ReactFlowProvider } from "@xyflow/react";
import { api, connectLive } from "./api";
import { Drawer } from "./Drawer";
import { Flow } from "./Flow";
import { useStore } from "./store";

function TopBar() {
  const game = useStore((s) => s.game);
  const status = useStore((s) => s.status);
  const live = useStore((s) => s.live);
  const nodes = useStore((s) => s.nodes);
  const follow = useStore((s) => s.follow);
  const setFollow = useStore((s) => s.setFollow);
  const focus = useStore((s) => s.focus);
  const notify = useStore((s) => s.notify);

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
    : "等待游戏启动";

  return (
    <header className="topbar">
      <div className="brand">Mimir</div>
      <div className="game">
        {game?.name ?? "—"} {game?.version && <span className="muted">v{game.version}</span>}
      </div>
      <div className="status">
        <span className={`dot ${dot}`} />
        <span className="status-text">{text}</span>
        {status.tainted && status.connected && (
          <span className="warn" title="当前状态来自直接跳转，变量可能与正常游玩不一致">状态不精确</span>
        )}
      </div>
      <div className="actions">
        {!status.connected && (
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
        <button
          className={follow ? "active" : ""}
          disabled={!status.current}
          onClick={() => {
            setFollow(true);
            if (status.current) focus(status.current);
          }}
          title="居中当前节点并跟随游戏"
        >
          ◎ 定位当前
        </button>
        <button
          disabled={!status.connected}
          onClick={() =>
            api.undo().then(
              () => notify("已撤回到跳转前"),
              (e) => notify(`撤回失败：${e.message}`, "error"),
            )
          }
          title="回到最近一次跳转之前"
        >
          ↶ 撤回跳转
        </button>
      </div>
    </header>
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

  useEffect(() => {
    void load();
    return connectLive(onLive, setLive);
  }, [load, onLive, setLive]);

  return (
    <div className="app">
      <TopBar />
      <main className="main">
        <ReactFlowProvider>
          {positions ? (
            <Flow />
          ) : (
            <div className="empty">
              {loading
                ? "加载中…"
                : status.connected
                  ? "正在从游戏导出剧情结构…"
                  : "还没有这个游戏的数据：请启动游戏（Agent 会自动导出）"}
            </div>
          )}
        </ReactFlowProvider>
        <Drawer />
      </main>
      <Toast />
    </div>
  );
}
