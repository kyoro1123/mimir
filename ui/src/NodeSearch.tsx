// Top bar navigation: back / forward through browsed nodes, and a node search.

import { useEffect, useState } from "react";
import { ArrowLeft, ArrowRight } from "lucide-react";
import { useStore } from "./store";

export function NodeNav() {
  const nodes = useStore((s) => s.nodes);
  const open = useStore((s) => s.open);
  const go = useStore((s) => s.go);
  const canBack = useStore((s) => s.hIndex > 0);
  const canForward = useStore((s) => s.hIndex < s.history.length - 1);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);

  // Alt+←/→ and the mouse's back / forward buttons, like a browser.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.altKey && (e.key === "ArrowLeft" || e.key === "ArrowRight")) go(e.key === "ArrowLeft" ? -1 : 1);
    };
    const onMouse = (e: MouseEvent) => {
      if (e.button === 3 || e.button === 4) go(e.button === 3 ? -1 : 1);
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("mouseup", onMouse);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("mouseup", onMouse);
    };
  }, [go]);

  const q = query.trim().toLowerCase();
  const results = q
    ? Object.values(nodes)
        .filter((n) => n.title.toLowerCase().includes(q) || n.labels.some((l) => l.toLowerCase().includes(q)))
        .slice(0, 12)
    : [];
  const choose = (key: string) => {
    open(key);
    setQuery("");
  };

  return (
    <div className="nav">
      <button className="icon" disabled={!canBack} onClick={() => go(-1)} title="后退（Alt+←）">
        <ArrowLeft size={16} />
      </button>
      <button className="icon" disabled={!canForward} onClick={() => go(1)} title="前进（Alt+→）">
        <ArrowRight size={16} />
      </button>
      <div className="search-box">
        <input
          className="search-input"
          value={query}
          placeholder="搜索节点（标题或 label）"
          onChange={(e) => {
            setQuery(e.target.value);
            setActive(0);
          }}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown") setActive((i) => Math.min(i + 1, results.length - 1));
            else if (e.key === "ArrowUp") setActive((i) => Math.max(i - 1, 0));
            else if (e.key === "Enter" && results[active]) choose(results[active].key);
            else if (e.key === "Escape") setQuery("");
          }}
        />
        {results.length > 0 && (
          <div className="dropdown">
            {results.map((n, i) => (
              <button
                key={n.key}
                className={i === active ? "active" : ""}
                onMouseDown={(e) => (e.preventDefault(), choose(n.key))}
              >
                {n.title}
                <span className="muted small"> {n.labels[0]}</span>
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
