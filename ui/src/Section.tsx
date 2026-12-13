// A foldable section heading, the same in every panel: title, count, chevron.
// Whether it is open is remembered per section.

import { ChevronDown, ChevronRight } from "lucide-react";
import { useState } from "react";

export function useFold(id: string): [boolean, () => void] {
  const [open, setOpen] = useState(() => localStorage.getItem(`mimir.fold.${id}`) !== "0");
  const toggle = () =>
    setOpen((o) => {
      localStorage.setItem(`mimir.fold.${id}`, o ? "0" : "1");
      return !o;
    });
  return [open, toggle];
}

export function SectionHead({
  title,
  n,
  note,
  open,
  onToggle,
}: {
  title: string;
  n: number;
  /** Said quietly after the count. */
  note?: string;
  open: boolean;
  onToggle: () => void;
}) {
  const Chevron = open ? ChevronDown : ChevronRight;
  return (
    <button className="section-head" onClick={onToggle}>
      <Chevron size={12} />
      {title} <span className="count">{n}</span>
      {note && <span className="note">· {note}</span>}
    </button>
  );
}
