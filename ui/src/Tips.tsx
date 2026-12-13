// One tooltip for the whole page, in the app's glass, instead of the system's
// square ones: any element with `data-tip` shows it after a short rest.

import { useEffect, useRef, useState } from "react";
import { usePlace } from "./place";

type Tip = { text: string; anchor: DOMRect };

export function Tips() {
  const [tip, setTip] = useState<Tip | null>(null);
  const box = useRef<HTMLDivElement>(null);
  // Above what it is about; under it when there is no room (the top bar).
  usePlace(box, tip?.anchor ?? null, "above");
  useEffect(() => {
    let timer = 0;
    let target: Element | null = null;
    const hide = () => {
      clearTimeout(timer);
      target = null;
      setTip(null);
    };
    const over = (e: PointerEvent) => {
      const el = (e.target as Element).closest("[data-tip]");
      if (el === target) return;
      hide();
      if (!el) return;
      target = el;
      timer = window.setTimeout(() => setTip({ text: (el as HTMLElement).dataset.tip!, anchor: el.getBoundingClientRect() }), 450);
    };
    // A tip outlives nothing: its element gone (a button that disappears as the game connects), it goes too.
    const gone = window.setInterval(() => target && !target.isConnected && hide(), 300);
    document.addEventListener("pointerover", over);
    document.addEventListener("pointerdown", hide);
    document.addEventListener("wheel", hide, { passive: true });
    return () => {
      hide();
      window.clearInterval(gone);
      document.removeEventListener("pointerover", over);
      document.removeEventListener("pointerdown", hide);
      document.removeEventListener("wheel", hide);
    };
  }, []);
  if (!tip) return null;
  return (
    <div ref={box} className="tip" style={{ visibility: "hidden" }}>
      {tip.text}
    </div>
  );
}
