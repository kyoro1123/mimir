// Scenes panel: starred scenes on top, then every scene, in the order picked on
// the canvas toolbar (core/order.ts): as the story plays (the default), by name
// family (when the names follow the story), or as the author wrote them (file,
// then line), with a heading where a scene group starts. Story order reads like
// a written walkthrough, one column of full-width cards: a choice heads its
// branch, a thin rule marks where branches meet. The picture comes first, as
// on the canvas. A click opens a scene; one picked elsewhere scrolls into view.
//
// Only the cards on screen are drawn, so thousands of scenes cost the same as a few.

import { Ban, CornerLeftUp, MessageSquare, Split, Star } from "lucide-react";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { outline, scriptOrder, type OutlineRow } from "./core/order";
import { Count } from "./Count";
import { useHues } from "./canvas";
import { plain } from "./text";
import { SectionHead, useFold } from "./Section";
import { shownOrder, useStore } from "./store";
import { Thumb } from "./Thumb";
import { useT } from "./i18n";

const HEAD = 32; // headings and other one-line rows
const RULE = 18; // where branches meet
const TEXT = 52; // a card's title row, and the gap below it
const EXTRA = 3; // cards drawn beyond each edge, so a fast scroll shows no gap

type Item =
  | { section: "fav" | "all"; n: number }
  | { group: string; hue: number | null }
  | { choice: string | null; dead: boolean }
  | { again: string }
  | { rule: true }
  | { key: string };

/** Story order as one column: its levels only show where branches meet again. */
function flatOutline(rows: OutlineRow[]): Item[] {
  const items: Item[] = [];
  let depth = 0;
  for (const r of rows) {
    if (r.depth < depth && !("choice" in r)) items.push({ rule: true });
    depth = r.depth;
    items.push("key" in r ? { key: r.key } : "again" in r ? { again: r.again } : { choice: r.choice, dead: r.dead });
  }
  return items;
}

export function ScenesPanel() {
  const t = useT();
  const nodes = useStore((s) => s.nodes);
  const groups = useStore((s) => s.sceneGroups);
  const names = useStore((s) => s.names);
  const shown = useStore(shownOrder);
  const favorites = useStore((s) => s.favorites);
  // The picked scene, else where the game is while following it.
  const selected = useStore((s) => s.selected ?? (s.follow ? s.status.current : null));
  const follow = useStore((s) => s.follow);
  const setFollow = useStore((s) => s.setFollow);
  // Scrolling the list by hand is browsing, as dragging the canvas: following pauses.
  const browse = () => follow && setFollow(false);
  const hues = useHues();
  const open = useStore((s) => s.open);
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
  const card = Math.round(view.w / 2) + TEXT; // a 2:1 picture as wide as the panel: enough to know a scene

  const all = useMemo((): Item[] => {
    if (shown === "story") return flatOutline(outline(nodes));
    if (shown === "names")
      return names!.flatMap((g) => [
        ...(g.keys.length > 1 ? [{ group: g.title, hue: null }] : []),
        ...g.keys.map((key) => ({ key })),
      ]);
    const titles = new Map(groups.map((g) => [g.id, g.title]));
    const items: Item[] = [];
    let last: string | null = null;
    for (const key of scriptOrder(nodes)) {
      const g = nodes[key].group;
      if (g && g !== last && titles.has(g)) items.push({ group: titles.get(g)!, hue: hues.get(key) ?? 220 });
      last = g;
      items.push({ key });
    }
    return items;
  }, [nodes, groups, hues, names, shown]);

  const { items, tops, height } = useMemo(() => {
    const starred = favorites.filter((k) => nodes[k]);
    const items: Item[] = [];
    if (starred.length) items.push({ section: "fav", n: starred.length });
    if (starred.length && favOpen) items.push(...starred.map((key) => ({ key })));
    items.push({ section: "all", n: Object.keys(nodes).length });
    if (allOpen) items.push(...all);
    const tops: number[] = [];
    let y = 0;
    for (const it of items) {
      tops.push(y);
      y += "key" in it ? card : "rule" in it ? RULE : HEAD;
    }
    tops.push(y);
    return { items, tops, height: y };
  }, [nodes, favorites, all, favOpen, allOpen, card]);

  // Starring or unstarring changes the list above "All": someone down in it
  // keeps what they look at in place instead of seeing it slide away.
  const allAt = tops[items.findIndex((it) => "section" in it && it.section === "all")];
  const lastAllAt = useRef(allAt);
  useLayoutEffect(() => {
    const before = lastAllAt.current;
    lastAllAt.current = allAt;
    if (box.current!.scrollTop > before) box.current!.scrollTop += allAt - before;
  }, [allAt]);

  // The scene in view moves to the middle of the list when it changes anywhere
  // else: the canvas, search, the drawer, the game moving on. A card clicked
  // here stays under the pointer. Starring or folding moves nothing. A new
  // order rearranges the whole list: the scene jumps back to the middle at once.
  const clickedHere = useRef(false);
  const lastShown = useRef<{ key: string | null; order: string } | null>(null);
  useEffect(() => {
    const el = box.current;
    const i = items.findLastIndex((it) => "key" in it && it.key === selected);
    const last = lastShown.current;
    // Not before the panel is measured: card heights (and so where it is) follow its width.
    if (!el || !view.w || i < 0 || (last?.key === selected && last.order === shown)) return;
    const jump = !last || last.order !== shown;
    lastShown.current = { key: selected, order: shown };
    if (!jump && clickedHere.current) return void (clickedHere.current = false);
    el.scrollTo({ top: tops[i] - (el.clientHeight - card) / 2, behavior: jump ? "instant" : "smooth" });
  }, [selected, shown, items, tops, card, view.w]);

  // The items on screen.
  let first = 0;
  while (first < items.length - 1 && tops[first + 1] < view.top) first++;
  first = Math.max(0, first - EXTRA);
  let end = first;
  while (end < items.length && tops[end] < view.top + view.h) end++;
  end = Math.min(items.length, end + EXTRA);

  return (
    <div
      ref={box}
      className="panel-body scenes"
      onScroll={measure}
      onWheel={browse}
      onPointerDown={(e) => e.target === e.currentTarget && browse()} // the scrollbar
    >
      <div ref={list} style={{ height, position: "relative" }}>
        {items.slice(first, end).map((it, j) => {
          const i = first + j;
          const style: CSSProperties = { top: tops[i] };
          if ("section" in it)
            return (
              <div key={it.section} className="scenes-row" style={style}>
                <SectionHead
                  title={t(it.section === "fav" ? "scenes.favorites" : "scenes.all")}
                  n={it.n}
                  note={it.section === "all" ? t(`order.${shown}`) : undefined}
                  open={it.section === "fav" ? favOpen : allOpen}
                  onToggle={it.section === "fav" ? toggleFav : toggleAll}
                />
              </div>
            );
          if ("group" in it)
            return (
              <div
                key={`g${i}`}
                className={`scenes-row scene-group ${it.hue === null ? "plain" : ""}`}
                style={{ ...style, "--hue": it.hue } as CSSProperties}
              >
                {it.group}
              </div>
            );
          if ("rule" in it) return <div key={`r${i}`} className="scenes-row scene-rule" style={style} />;
          if ("choice" in it)
            return (
              <div key={`c${i}`} className="scenes-row scene-choice" style={style}>
                <Split size={12} />
                {it.dead && (
                  <span className="dead" data-tip={t("scenes.dead")}>
                    <Ban size={12} />
                  </span>
                )}
                {it.choice && <span className="text">{plain(it.choice)}</span>}
              </div>
            );
          if ("again" in it)
            return (
              <button
                key={`a${i}`}
                className="scenes-row scene-again"
                style={style}
                onClick={() => open(it.again)}
                data-tip={t("scenes.above")}
              >
                <CornerLeftUp size={12} />
                <span className="text">{nodes[it.again].title}</span>
              </button>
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
  const t = useT();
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
          {n.lines > 0 && <Count icon={MessageSquare} n={n.lines} tip={t("count.lines", { n: n.lines })} />}
        </span>
      </button>
      <button
        className={`icon scene-star ${starred ? "on" : ""}`}
        onClick={() => toggleFavorite(k)}
        data-tip={t(starred ? "star.remove" : "star.add")}
      >
        <Star size={14} fill={starred ? "currentColor" : "none"} />
      </button>
    </div>
  );
}
