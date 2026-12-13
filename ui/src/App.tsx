// Layout: top bar (game, browsing, status, game actions; also the title bar); a left rail that
// opens the favorites or variables panel; the canvas, with its own view tools;
// the selected node's details on the right.

import { useEffect, useRef, useState } from "react";
import { ReactFlowProvider } from "@xyflow/react";
import {
  Braces, ChevronDown, FileText, Focus, GalleryVertical, Languages, ListTree, LocateFixed, Lock, LockOpen, MapIcon,
  PanelLeftClose, PanelLeftOpen, Play, Tags,
  type LucideIcon,
} from "lucide-react";
import type { Order } from "./core/order";
import { api } from "./api";
import { WindowControls } from "./desktop";
import { Drawer } from "./Drawer";
import { ScenesPanel } from "./Scenes";
import { Flow } from "./Flow";
import { AddGame, GameMenu } from "./Games";
import { LocalFlow } from "./LocalFlow";
import { NodeNav } from "./NodeSearch";
import { useLang, useT, type Key } from "./i18n";
import { Help } from "./Help";
import { Tips } from "./Tips";
import { shownOrder, useStore, type Panel } from "./store";
import { VarsPanel } from "./Vars";

function TopBar() {
  const t = useT();
  const lang = useLang((s) => s.lang);
  const setLang = useLang((s) => s.setLang);
  const version = useStore((s) => s.version);
  const status = useStore((s) => s.status);
  const nodes = useStore((s) => s.nodes);
  const positions = useStore((s) => s.positions);
  const setUnlock = useStore((s) => s.setUnlock);

  const cur = status.current ? nodes[status.current] : null;
  const dot = status.connected ? (status.status === "exporting" ? "busy" : "on") : "off";
  const text = status.connected
    ? status.status === "exporting"
      ? t("status.reading")
      : status.mainMenu
        ? t("status.mainMenu")
        : cur
          ? cur.title
          : t("status.connected")
    : status.game
      ? t("status.waiting")
      : t("status.noGame");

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
      <div
        className="status"
        data-tauri-drag-region
        data-tip={t(
          status.connected
            ? status.status === "exporting"
              ? "status.tip.reading"
              : "status.tip.connected"
            : status.game
              ? "status.tip.waiting"
              : "status.tip.noGame",
        )}
      >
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

const PANELS: { id: Panel; icon: LucideIcon; title: Key }[] = [
  { id: "scenes", icon: GalleryVertical, title: "panel.scenes" },
  { id: "vars", icon: Braces, title: "panel.vars" },
];

/**
 * The left panel: its tabs on top, then the open one. Both stay mounted, only
 * hidden, so switching or collapsing keeps where each was (the list's place, a
 * filter, rows opened); a hidden variables panel asks the game nothing.
 */
function SidePanel() {
  const t = useT();
  const panel = useStore((s) => s.panel);
  const lastPanel = useStore((s) => s.lastPanel);
  const setPanel = useStore((s) => s.setPanel);
  const tab = panel ?? lastPanel;
  return (
    <aside className={`panel glass ${panel ? "" : "closed"}`}>
      <div className="segmented panel-tabs">
        {PANELS.map((p) => (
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

/** How the scenes are ordered (core/order.ts): one choice for the canvas and the scenes panel. */
export const ORDERS: { id: Order; icon: LucideIcon; name: Key; hint: Key }[] = [
  { id: "story", icon: ListTree, name: "order.story", hint: "order.story.hint" },
  { id: "names", icon: Tags, name: "order.names", hint: "order.names.hint" },
  { id: "script", icon: FileText, name: "order.script", hint: "order.script.hint" },
];

/** The order, named on its button; the menu says what each one does. */
function OrderMenu() {
  const t = useT();
  const order = useStore(shownOrder);
  const setOrder = useStore((s) => s.setOrder);
  const hasNames = useStore((s) => s.names !== null);
  const relayout = useStore((s) => s.relayout);
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: PointerEvent) => !ref.current!.contains(e.target as Node) && setOpen(false);
    document.addEventListener("pointerdown", close);
    return () => document.removeEventListener("pointerdown", close);
  }, [open]);
  const shown = ORDERS.find((o) => o.id === order)!;
  return (
    <div className="order-menu" ref={ref}>
      <button className={relayout ? "busy" : ""} onClick={() => setOpen((o) => !o)}>
        <shown.icon size={14} />
        {t(shown.name)}
        <ChevronDown size={12} />
      </button>
      {open && (
        <div className="menu">
          {ORDERS.filter((o) => o.id !== "names" || hasNames).map((o) => (
            <button
              key={o.id}
              className={o.id === order ? "active" : ""}
              onClick={() => {
                setOpen(false);
                setOrder(o.id);
              }}
            >
              <o.icon size={16} />
              <span className="menu-text">
                {t(o.name)}
                <span className="muted">{t(o.hint)}</span>
              </span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/** What the canvas shows, and where it looks. Floats beside the left panel. */
function CanvasTools() {
  const t = useT();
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
        <button
          className={follow ? "active" : ""}
          onClick={() => {
            // Back to the game: nothing picked, the drawer and the view follow it again.
            select(null);
            setFollow(true);
            focus(current);
          }}
          data-tip={t(follow ? "follow.on" : "follow.off")}
        >
          <LocateFixed size={14} />
        </button>
      )}
    </div>
  );
}

/** Widths of the floating panels; the CSS matches. */
const DRAWER = 380;
const PANEL = 380; // the left panel: fixed, like the drawer

function LaunchButton() {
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

/** One line at the bottom; a click puts it away. */
function Toast() {
  const toast = useStore((s) => s.toast);
  const dismiss = useStore((s) => s.dismissToast);
  if (!toast) return null;
  return (
    <div className={`toast ${toast.level}`} onClick={dismiss}>
      {toast.text}
    </div>
  );
}

/** The first jump: what jumping does, read once before the game is moved. */
function JumpNote() {
  const t = useT();
  const pending = useStore((s) => s.pendingJump);
  const answer = useStore((s) => s.answerJump);
  const title = useStore((s) => (pending ? s.nodes[pending]?.title : null));
  if (!pending) return null;
  return (
    <div className="scrim" onPointerDown={(e) => e.target === e.currentTarget && answer(false)}>
      <div className="note glass" role="dialog" aria-labelledby="jump-title">
        <h3 id="jump-title">{t("jump.title")}</h3>
        <p className="note-scene">{title}</p>
        <p>{t("jump.body")}</p>
        <p>{t("jump.save")}</p>
        <p className="muted small">{t("jump.once")}</p>
        <div className="note-actions">
          <button onClick={() => answer(false)}>{t("games.cancel")}</button>
          <button className="primary" onClick={() => answer(true)}>
            <Play size={14} />
            {t("jump.go")}
          </button>
        </div>
      </div>
    </div>
  );
}

export function App() {
  const t = useT();
  const lang = useLang((s) => s.lang);
  useEffect(() => void (document.documentElement.lang = lang === "zh" ? "zh-CN" : "en"), [lang]);
  const load = useStore((s) => s.load);
  const onLive = useStore((s) => s.onLive);
  const loading = useStore((s) => s.loading);
  const positions = useStore((s) => s.positions);
  const status = useStore((s) => s.status);
  const loadLibrary = useStore((s) => s.loadLibrary);
  const view = useStore((s) => s.view);
  const panel = useStore((s) => s.panel);
  const setInsets = useStore((s) => s.setInsets);
  // The panels float over the canvas: tell it what they cover, so it centers in the clear part.
  useEffect(() => {
    setInsets({ left: positions && panel ? PANEL + 16 : 0, right: positions ? DRAWER + 8 : 0 });
  }, [positions, panel, setInsets]);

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
              <SidePanel key={status.game?.root} />
              <CanvasTools />
            </>
          ) : (
            <div className="empty">
              {loading ? (
                <div className="loading">{t("app.loading")}</div>
              ) : !status.game ? (
                <div className="welcome">
                  <h2>{t("welcome.title")}</h2>
                  <p className="muted">{t("welcome.hint")}</p>
                  <AddGame />
                </div>
              ) : status.connected ? (
                <div className="loading">
                  {t("status.reading")}
                  <span className="small">{t("app.readingSlow")}</span>
                </div>
              ) : (
                <div className="welcome">
                  <p>{t("app.readAfterLaunch")}</p>
                  <div>
                    <LaunchButton />
                  </div>
                  <p className="muted small">{t("app.alreadyRunning")}</p>
                </div>
              )}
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
