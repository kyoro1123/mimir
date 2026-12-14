// What shows over everything, for a moment: a toast.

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
