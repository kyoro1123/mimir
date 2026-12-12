// Left panel: the player's starred nodes for quick access, and a search over
// the variables the story's conditions test.

import { useStore } from "./store";
import { VarSearch } from "./Vars";

export function Sidebar() {
  const favorites = useStore((s) => s.favorites);
  const nodes = useStore((s) => s.nodes);
  const selected = useStore((s) => s.selected);
  const select = useStore((s) => s.select);
  const focus = useStore((s) => s.focus);
  const toggleFavorite = useStore((s) => s.toggleFavorite);
  const shown = favorites.filter((k) => nodes[k]);

  return (
    <aside className="sidebar">
      <section>
        <h4>收藏</h4>
        {shown.length === 0 && <p className="muted small">在右侧节点详情里点 ☆ 收藏节点</p>}
        {shown.map((k) => (
          <div key={k} className={`fav ${k === selected ? "active" : ""}`}>
            <button
              className="side-link"
              onClick={() => {
                select(k);
                focus(k);
              }}
            >
              {nodes[k].title}
            </button>
            <button className="icon small" onClick={() => toggleFavorite(k)} aria-label="取消收藏">
              ✕
            </button>
          </div>
        ))}
      </section>
      <VarSearch />
    </aside>
  );
}
