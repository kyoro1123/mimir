// Small behaviours several components share.

import { useEffect, useRef, useState } from "react";

/**
 * A popover's open state: a press anywhere outside the returned ref closes it.
 * The menus and cards that drop down from the bars use it.
 */
export function usePopover<T extends HTMLElement>() {
  const [open, setOpen] = useState(false);
  const ref = useRef<T>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: PointerEvent) => !ref.current!.contains(e.target as Node) && setOpen(false);
    document.addEventListener("pointerdown", close);
    return () => document.removeEventListener("pointerdown", close);
  }, [open]);
  return { open, setOpen, ref };
}
