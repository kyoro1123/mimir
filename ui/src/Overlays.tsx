// What shows over everything, for a moment: a toast, and the note read once
// before the first jump.

import { Play } from "lucide-react";
import { useT } from "./i18n";
import { useStore } from "./store";

/** One line at the bottom; a click puts it away. */
export function Toast() {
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
export function JumpNote() {
  const t = useT();
  const pending = useStore((s) => s.pendingJump);
  const answer = useStore((s) => s.answerJump);
  const title = useStore((s) => (pending ? s.nodes[pending]?.title : null));
  if (!pending) return null;
  return (
    <div className="scrim" onPointerDown={(e) => e.target === e.currentTarget && answer(false)}>
      <div className="dialog glass" role="dialog" aria-labelledby="jump-title">
        <h3 id="jump-title">{t("jump.title")}</h3>
        <p className="dialog-scene">{title}</p>
        <p>{t("jump.body")}</p>
        <p>{t("jump.save")}</p>
        <p className="muted small">{t("jump.once")}</p>
        <div className="dialog-actions">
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
