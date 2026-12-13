import { useEffect, useRef, useState } from "react";
import { ChevronDown, X } from "lucide-react";
import { api } from "./api";
import { useStore } from "./store";
import { useT } from "./i18n";

/** Path input + native folder picker; adds the game and opens it. */
export function AddGame({ onDone }: { onDone?: () => void }) {
  const t = useT();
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
      const picked = await api.pickFolder();
      if (picked) await add(picked);
    } catch (e) {
      notify(t("games.pickerFailed", { error: (e as Error).message }), "error");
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
        placeholder={t("games.path")}
        disabled={busy}
      />
      <button type="button" onClick={browse} disabled={busy}>
        {t("games.browse")}
      </button>
      <button type="submit" className="primary" disabled={busy || !path.trim()}>
        {t("games.addButton")}
      </button>
    </form>
  );
}

/** Top-bar switcher: current game, other games in the library, add / remove. */
export function GameMenu() {
  const t = useT();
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
      notify(t("games.openFailed", { error: (e as Error).message }), "error");
    }
  };

  const remove = async (root: string, name: string) => {
    if (!(await api.confirmRemove(name))) return;
    try {
      await api.removeGame(root);
      notify(t("games.removed"));
      void loadLibrary();
    } catch (e) {
      notify(t("games.removeFailed", { error: (e as Error).message }), "error");
    }
  };

  return (
    <div className="game-menu" ref={ref}>
      <button className="game-current" onClick={() => setOpen((v) => !v)} data-tip={status.game?.root}>
        {status.game?.name ?? t("games.choose")}
        <ChevronDown size={14} />
      </button>
      {open && (
        <div className="game-popover">
          {library.map((g) => (
            <div key={g.root} className={`game-row ${g.current ? "current" : ""}`}>
              <button className="game-open" onClick={() => switchTo(g.root)} disabled={g.current}>
                <span className="game-name">{g.name}</span>
                <span className="game-root">{g.root}</span>
              </button>
              <button className="icon" onClick={() => remove(g.root, g.name)}>
                <X size={14} />
              </button>
            </div>
          ))}
          {library.length === 0 && <div className="muted game-row">{t("games.none")}</div>}
          <div className="game-add">
            <div className="muted">{t("games.add")}</div>
            <AddGame onDone={() => setOpen(false)} />
          </div>
        </div>
      )}
    </div>
  );
}
