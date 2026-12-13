// Scenes panel: starred scenes on top, then every scene in the order the author
// wrote them (file, then line), with a heading where a scene group starts. The
// picture comes first, as on the canvas. A click opens a scene; one
// picked elsewhere scrolls into view.
//
// Only the cards on screen are drawn, so thousands of scenes cost the same as a few.

import { MessageSquare, Star } from "lucide-react";
import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { Count } from "./Count";
import { useHues } from "./Flow";
import { SectionHead, useFold } from "./Section";
import { useStore } from "./store";
import { Thumb } from "./Thumb";

const HEAD = 32; // section and scene-group headings
const TEXT = 52; // a card's title row, and the gap below it
const EXTRA = 3; // cards drawn beyond each edge, so a fast scroll shows no gap

type Item = { section: "fav" | "all"; n: number } | { group: string; hue: number } | { key: string };

export function ScenesPanel() {
  const nodes = useStore((s) => s.nodes);
  const groups = useStore((s) => s.groups);
  const favorites = useStore((s) => s.favorites);
  // Like the drawer: the picked scene, else where the game is.
  const selected = useStore((s) => s.selected ?? s.status.current);
  const hues = useHues();
  const [favOpen, toggleFav] = useFold("favorites");
  const [allOpen, toggleAll] = useFold("scenes");

  const box = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const [view, setView] = useState({ top: 0, h: 0, w: 0 });
  const measure = () => {
    const el = box.current!;
    setView({ top: el.scrollTop, h: el.clientHeight, w: list.current!.clientWidth });
  };
  useEffect(() => {
    const ro = new ResizeObserver(measure);
    ro.observe(box.current!);
    return () => ro.disconnect();
  }, []);
  const card = Math.round((view.w * 9) / 16) + TEXT; // a 16:9 picture as wide as the panel

  const order = useMemo(
    () =>
      Object.values(nodes)
        .sort(
          (a, b) =>
            (a.file ?? "￿").localeCompare(b.file ?? "￿", undefined, { numeric: true }) ||
            (a.line ?? 0) - (b.line ?? 0),
        )
        .map((n) => n.key),
    [nodes],
  );

  const { items, tops, height } = useMemo(() => {
    const titles = new Map(groups.map((g) => [g.id, g.title]));
    const starred = favorites.filter((k) => nodes[k]);
    const items: Item[] = [{ section: "fav", n: starred.length }];
    if (favOpen) items.push(...starred.map((key) => ({ key })));
    items.push({ section: "all", n: order.length });
    if (allOpen) {
      let last: string | null = null;
      for (const key of order) {
        const g = nodes[key].group;
        if (g && g !== last && titles.has(g)) items.push({ group: titles.get(g)!, hue: hues.get(key) ?? 220 });
        last = g;
        items.push({ key });
      }
    }
    const tops: number[] = [];
    let y = 0;
    for (const it of items) {
      tops.push(y);
      y += "key" in it ? card : HEAD;
    }
    return { items, tops, height: y };
  }, [nodes, groups, favorites, order, hues, favOpen, allOpen, card]);

  // That scene moves to the middle of the list (the full list) when it changes
  // anywhere else: the canvas, search, the drawer, the game moving on. A card
  // clicked here stays under the pointer.
  // Only a change of scene moves the list: not starring a card, not folding a section.
  const clickedHere = useRef(false);
  const shown = useRef<string | null>(null);
  useEffect(() => {
    const el = box.current;
    const i = items.findLastIndex((it) => "key" in it && it.key === selected);
    if (!el || i < 0 || selected === shown.current) return;
    const first = shown.current === null;
    shown.current = selected;
    if (clickedHere.current) return void (clickedHere.current = false);
    el.scrollTo({ top: tops[i] - (el.clientHeight - card) / 2, behavior: first ? "instant" : "smooth" });
  }, [selected, items, tops, card]);

  // The items on screen.
  let first = 0;
  while (first < items.length - 1 && tops[first + 1] < view.top) first++;
  first = Math.max(0, first - EXTRA);
  let end = first;
  while (end < items.length && tops[end] < view.top + view.h) end++;
  end = Math.min(items.length, end + EXTRA);

  return (
    <div ref={box} className="panel-body scenes" onScroll={measure}>
      <div ref={list} style={{ height, position: "relative" }}>
        {items.slice(first, end).map((it, j) => {
          const i = first + j;
          const style: CSSProperties = { top: tops[i] };
          if ("section" in it)
            return (
              <div key={it.section} className="scenes-row" style={style}>
                <SectionHead
                  title={it.section === "fav" ? "收藏" : "全部"}
                  n={it.n}
                  open={it.section === "fav" ? favOpen : allOpen}
                  onToggle={it.section === "fav" ? toggleFav : toggleAll}
                />
              </div>
            );
          if ("group" in it)
            return (
              <div key={`g${i}`} className="scenes-row scene-group" style={{ ...style, "--hue": it.hue } as CSSProperties}>
                {it.group}
              </div>
            );
          return (
            <SceneCard
              key={`${i}-${it.key}`}
              k={it.key}
              style={{ ...style, height: card - 10 }}
              onOpen={() => (clickedHere.current = it.key !== selected)}
            />
          );
        })}
      </div>
    </div>
  );
}

function SceneCard({ k, style, onOpen }: { k: string; style: CSSProperties; onOpen: () => void }) {
  const n = useStore((s) => s.nodes[k]);
  const active = useStore((s) => s.selected === k);
  const here = useStore((s) => s.status.current === k);
  const seen = useStore((s) => s.visited.has(k));
  const starred = useStore((s) => s.favorites.includes(k));
  const open = useStore((s) => s.open);
  const toggleFavorite = useStore((s) => s.toggleFavorite);
  const cls = ["scene-card", active ? "active" : "", here ? "current" : "", seen ? "" : "unvisited"].join(" ");
  return (
    <div className={cls} style={style}>
      <button
        className="scene-open"
        onClick={() => {
          onOpen();
          open(k);
        }}
      >
        {n.cover?.kind === "image" ? <Thumb file={n.cover.file} width={320} /> : <span className="scene-noimg" />}
        <span className="scene-text">
          <span className="scene-name">{n.title}</span>
          {n.lines > 0 && <Count icon={MessageSquare} n={n.lines} />}
        </span>
      </button>
      <button className={`icon scene-star ${starred ? "on" : ""}`} onClick={() => toggleFavorite(k)}>
        <Star size={14} fill={starred ? "currentColor" : "none"} />
      </button>
    </div>
  );
}
