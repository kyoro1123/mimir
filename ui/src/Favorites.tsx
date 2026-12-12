// Favorites panel: starred nodes as picture cards, so players recognise them.

import { mediaUrl } from "./api";
import { useStore } from "./store";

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
      {shown.length === 0 && <p className="muted small">在右侧节点详情里点 ☆ 收藏节点</p>}
      {shown.map((k) => {
        const n = nodes[k];
        return (
          <div key={k} className={`fav-card ${k === selected ? "active" : ""}`}>
            <button className="fav-open" onClick={() => open(k)}>
              {n.cover?.kind === "image" ? (
                <img src={mediaUrl(n.cover.file, 320)} loading="lazy" alt="" />
              ) : (
                <div className="fav-noimg" />
              )}
              <div className="fav-title">{n.title}</div>
              <div className="fav-label muted small">{n.labels[0]}</div>
            </button>
            <button className="fav-x" onClick={() => toggleFavorite(k)} aria-label="取消收藏" title="取消收藏">
              ✕
            </button>
          </div>
        );
      })}
    </div>
  );
}
