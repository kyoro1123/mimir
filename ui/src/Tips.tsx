// One tooltip for the whole page, in the app's glass, instead of the system's
// square ones: any element with `data-tip` shows it after a short rest.

import { useEffect, useState } from "react";

type Tip = { text: string; x: number; y: number; below: boolean };

export function Tips() {
  const [tip, setTip] = useState<Tip | null>(null);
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
      timer = window.setTimeout(() => {
        const r = el.getBoundingClientRect();
        // Under things near the top of the window, above everything else.
        const below = r.top < 80;
        setTip({ text: (el as HTMLElement).dataset.tip!, x: r.left + r.width / 2, y: below ? r.bottom + 8 : r.top - 8, below });
      }, 450);
    };
    document.addEventListener("pointerover", over);
    document.addEventListener("pointerdown", hide);
    document.addEventListener("wheel", hide, { passive: true });
    return () => {
      hide();
      document.removeEventListener("pointerover", over);
      document.removeEventListener("pointerdown", hide);
      document.removeEventListener("wheel", hide);
    };
  }, []);
  if (!tip) return null;
  const x = Math.min(Math.max(tip.x, 120), window.innerWidth - 120);
  return (
    <div className="tip" style={{ left: x, top: tip.y, transform: `translate(-50%, ${tip.below ? "0" : "-100%"})` }}>
      {tip.text}
    </div>
  );
}
