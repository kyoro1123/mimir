// The desktop shell (Tauri): our own title bar, with Mica behind it on Windows 11.
// In a plain browser none of this shows.

import { invoke, isTauri } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";

export const desktop = isTauri();

if (desktop) {
  void invoke<boolean>("mica").then((ok) => ok && document.documentElement.classList.add("mica"));
}

export function WindowControls() {
  const w = getCurrentWindow();
  return (
    <div className="win-controls">
      <button onClick={() => w.minimize()} title="最小化">─</button>
      <button onClick={() => w.toggleMaximize()} title="最大化">☐</button>
      <button className="close" onClick={() => w.close()} title="关闭">✕</button>
    </div>
  );
}
