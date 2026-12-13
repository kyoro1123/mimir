// Where a floating box (a tip) goes beside what it is about: centred on it, on
// the preferred side if it fits there, else the other; slid along only as far
// as needed to stay inside the window. Measured, not guessed: a short tip stays
// right next to its button even at the window's edge.

import { useLayoutEffect, type RefObject } from "react";

const GAP = 8; // from the element
const EDGE = 8; // from the window's edge

export function usePlace(box: RefObject<HTMLElement | null>, anchor: DOMRect | null, prefer: "above" | "below") {
  useLayoutEffect(() => {
    const el = box.current;
    if (!el || !anchor) return;
    const { width: w, height: h } = el.getBoundingClientRect();
    const above = anchor.top - GAP - h;
    const below = anchor.bottom + GAP;
    const fitsAbove = above >= EDGE;
    const fitsBelow = below + h <= window.innerHeight - EDGE;
    const top = prefer === "above" ? (fitsAbove || !fitsBelow ? above : below) : fitsBelow || !fitsAbove ? below : above;
    const left = anchor.left + anchor.width / 2 - w / 2;
    el.style.left = `${Math.min(Math.max(left, EDGE), window.innerWidth - EDGE - w)}px`;
    el.style.top = `${Math.max(top, EDGE)}px`;
    el.style.visibility = "visible";
  });
}
