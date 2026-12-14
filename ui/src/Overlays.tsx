// What shows over everything, for a moment: a toast, and the note read once
// before the first jump.

import { Play, Save, SkipForward, TriangleAlert } from "lucide-react";
import { useT } from "./i18n";
import { useStore } from "./store";
import { Thumb } from "./Thumb";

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
  const node = useStore((s) => (pending ? s.nodes[pending] : undefined));
  if (!pending) return null;
  const cover = node?.cover?.kind === "image" ? node.cover.file : null;
  const points = [
    [SkipForward, t("jump.skip")],
    [TriangleAlert, t("jump.error")],
    [Save, t("jump.save")],
  ] as const;
  return (
    <div className="scrim" onPointerDown={(e) => e.target === e.currentTarget && answer(false)}>
      <div className="dialog" role="dialog" aria-labelledby="jump-title">
        <div className="dialog-hero">
          {cover && <Thumb file={cover} width={760} />}
          <div className="dialog-heading">
            <span className="small" id="jump-title">{t("jump.title")}</span>
            <h3>{node?.title}</h3>
          </div>
        </div>
        <ul className="dialog-points">
          {points.map(([Icon, text]) => (
            <li key={text}>
              <Icon size={15} />
              <span>{text}</span>
            </li>
          ))}
        </ul>
        <div className="dialog-actions">
          <span className="muted small">{t("jump.once")}</span>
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
