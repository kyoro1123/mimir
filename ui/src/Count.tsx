import type { LucideIcon } from "lucide-react";

/** A number with a line icon saying what it counts: no words, so nothing to translate. */
export function Count({ icon: Icon, n, tip }: { icon: LucideIcon; n: number; tip?: string }) {
  return (
    <span className="count-i" data-tip={tip}>
      <Icon size={12} />
      {n}
    </span>
  );
}
