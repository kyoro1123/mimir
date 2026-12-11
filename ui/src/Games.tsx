import { useEffect, useRef, useState } from "react";
import { api } from "./api";
import { useStore } from "./store";

/** Path input + native folder picker; adds the game and opens it. */
export function AddGame({ onDone }: { onDone?: () => void }) {
  const notify = useStore((s) => s.notify);
  const [path, setPath] = useState("");
  const [busy, setBusy] = useState(false);

  const add = async (p: string) => {
    if (!p.trim()) return;
    setBusy(true);
    try {
      await api.addGame(p.trim());
      setPath("");
      onDone?.();
    } catch (e) {
      notify((e as Error).message, "error");
    } finally {
      setBusy(false);
    }
  };

  const browse = async () => {
    setBusy(true);
    try {
      const { path: picked } = await api.pickFolder();
      if (picked) await add(picked);
    } catch (e) {
      notify(`无法打开文件夹选择框：${(e as Error).message}`, "error");
    } finally {
      setBusy(false);
    }
  };

  return (
    <form
      className="add-game"
      onSubmit={(e) => {
        e.preventDefault();
        void add(path);
      }}
    >
      <input
        value={path}
        onChange={(e) => setPath(e.target.value)}
        placeholder="粘贴游戏文件夹路径（含 game 目录的那一层）"
        disabled={busy}
      />
      <button type="button" onClick={browse} disabled={busy}>
        浏览…
      </button>
      <button type="submit" className="primary" disabled={busy || !path.trim()}>
        添加
      </button>
    </form>
  );
}

/** Top-bar switcher: current game, other games in the library, add / remove. */
export function GameMenu() {
  const library = useStore((s) => s.library);
  const status = useStore((s) => s.status);
  const loadLibrary = useStore((s) => s.loadLibrary);
  const notify = useStore((s) => s.notify);
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    void loadLibrary();
    const close = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [open, loadLibrary]);

  const switchTo = async (root: string) => {
    setOpen(false);
    try {
      await api.openGame(root);
    } catch (e) {
      notify(`打开失败：${(e as Error).message}`, "error");
    }
  };

  const remove = async (root: string, name: string) => {
    if (!window.confirm(`从游戏库移除「${name}」？\n同时会删除 Mimir 放进游戏目录的 Agent 文件，不影响游戏本身和存档。`)) return;
    try {
      const r = await api.removeGame(root);
      notify(r.uninstalled?.length ? `已移除，并清理了 ${r.uninstalled.length} 个 Agent 文件` : "已移除");
      void loadLibrary();
    } catch (e) {
      notify(`移除失败：${(e as Error).message}`, "error");
    }
  };

  return (
    <div className="game-menu" ref={ref}>
      <button className="game-current" onClick={() => setOpen((v) => !v)} title={status.game?.root}>
        {status.game?.name ?? "选择游戏"} ▾
      </button>
      {open && (
        <div className="game-popover">
          {library.map((g) => (
            <div key={g.root} className={`game-row ${g.current ? "current" : ""}`}>
              <button className="game-open" onClick={() => switchTo(g.root)} disabled={g.current} title={g.root}>
                <span className="game-name">{g.name}</span>
                <span className="game-root">{g.root}</span>
              </button>
              <button className="icon" onClick={() => remove(g.root, g.name)} title="从游戏库移除">
                ✕
              </button>
            </div>
          ))}
          {library.length === 0 && <div className="muted small game-row">游戏库是空的</div>}
          <div className="game-add">
            <div className="small muted">添加游戏</div>
            <AddGame onDone={() => setOpen(false)} />
          </div>
        </div>
      )}
    </div>
  );
}
