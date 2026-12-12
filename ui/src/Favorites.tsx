// Favorites panel: starred nodes as picture cards, so players recognise them.

import { X } from "lucide-react";
import { useStore } from "./store";
import { Thumb } from "./Thumb";

export function FavoritesPanel() {
  const favorites = useStore((s) => s.favorites);
  const nodes = useStore((s) => s.nodes);
  const selected = useStore((s) => s.selected);
  const open = useStore((s) => s.open);
  const toggleFavorite = useStore((s) => s.toggleFavorite);
  const shown = favorites.filter((k) => nodes[k]);

  return (
    <div className="panel-body">
      <h3>收藏</h3>
      {shown.length === 0 && <p className="muted">还没有收藏</p>}
      {shown.map((k) => {
        const n = nodes[k];
        return (
          <div key={k} className={`fav-card ${k === selected ? "active" : ""}`}>
            <button className="fav-open" onClick={() => open(k)}>
              {n.cover?.kind === "image" ? (
                <Thumb file={n.cover.file} width={320} />
              ) : (
                <div className="fav-noimg" />
              )}
              <div className="fav-title">{n.title}</div>
              <div className="fav-label muted small">{n.labels[0]}</div>
            </button>
            <button className="fav-x" onClick={() => toggleFavorite(k)} title="取消收藏">
              <X size={14} />
            </button>
          </div>
        );
      })}
    </div>
  );
}
