// Top bar navigation: back / forward through browsed nodes, and a node search.

import { useEffect, useState } from "react";
import { ArrowLeft, ArrowRight } from "lucide-react";
import { useStore } from "./store";
import { useT } from "./i18n";

export function NodeNav() {
  const t = useT();
  const nodes = useStore((s) => s.nodes);
  const open = useStore((s) => s.open);
  const go = useStore((s) => s.go);
  const canBack = useStore((s) => s.hIndex > 0);
  const canForward = useStore((s) => s.hIndex < s.history.length - 1);
  const [query, setQuery] = useState("");

  // The mouse's back / forward buttons, like a browser.
  useEffect(() => {
    const onMouse = (e: MouseEvent) => {
      if (e.button === 3 || e.button === 4) go(e.button === 3 ? -1 : 1);
    };
    window.addEventListener("mouseup", onMouse);
    return () => window.removeEventListener("mouseup", onMouse);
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
      <button className="icon" disabled={!canBack} onClick={() => go(-1)} data-tip={t("nav.back")}>
        <ArrowLeft size={16} />
      </button>
      <button className="icon" disabled={!canForward} onClick={() => go(1)} data-tip={t("nav.forward")}>
        <ArrowRight size={16} />
      </button>
      <div className="search-box">
        <input
          className="search-input"
          value={query}
          placeholder={t("nav.search")}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && results[0]) choose(results[0].key);
            else if (e.key === "Escape") setQuery("");
          }}
        />
        {q && !results.length && <div className="dropdown muted none">{t("nav.noResults")}</div>}
        {results.length > 0 && (
          <div className="dropdown">
            {results.map((n) => (
              <button
                key={n.key}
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
