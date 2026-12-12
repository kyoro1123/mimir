// The desktop shell (Tauri): our own title bar, with Mica behind it on Windows 11.
// In a plain browser none of this shows.

import { invoke, isTauri } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { Minus, Square, X } from "lucide-react";

export const desktop = isTauri();

if (desktop) {
  void invoke<boolean>("mica").then((ok) => ok && document.documentElement.classList.add("mica"));
}

export function WindowControls() {
  const w = getCurrentWindow();
  return (
    <div className="win-controls">
      <button onClick={() => w.minimize()}><Minus size={16} strokeWidth={1.25} /></button>
      <button onClick={() => w.toggleMaximize()}><Square size={12} strokeWidth={1.25} /></button>
      <button className="close" onClick={() => w.close()}><X size={16} strokeWidth={1.25} /></button>
    </div>
  );
}
