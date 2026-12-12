// Variables tested by the story's conditions: see their in-game values and
// change them, e.g. to open a choice the current playthrough cannot take.

import { useEffect, useState } from "react";
import { useStore } from "./store";

/** Load the in-game values of `names` while the game is connected. */
export function useVarValues(names: string[]) {
  const connected = useStore((s) => s.status.connected);
  const fetchVars = useStore((s) => s.fetchVars);
  const key = names.join("\n");
  useEffect(() => {
    if (connected && key) void fetchVars(key.split("\n"));
  }, [connected, key, fetchVars]);
}

export function VarRow({ name }: { name: string }) {
  const value = useStore((s) => s.varValues[name]);
  const connected = useStore((s) => s.status.connected);
  const setVar = useStore((s) => s.setVar);
  const [draft, setDraft] = useState<string | null>(null);

  return (
    <div className="var-row">
      <code className="var-name" title={name}>
        {name}
      </code>
      {value?.type === "bool" ? (
        <button
          className="var-bool"
          disabled={!connected}
          onClick={() => void setVar(name, value.repr === "True" ? "False" : "True")}
        >
          {value.repr}
        </button>
      ) : (
        <input
          className="var-input"
          disabled={!connected}
          value={draft ?? value?.repr ?? ""}
          placeholder={!connected ? "游戏未连接" : value === null ? "未定义" : "…"}
          title="回车修改。填 Python 写法：5、True、'kim'"
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && draft !== null) {
              void setVar(name, draft);
              setDraft(null);
            } else if (e.key === "Escape") setDraft(null);
          }}
          onBlur={() => setDraft(null)}
        />
      )}
    </div>
  );
}

/** Search every variable the story's conditions test. */
export function VarSearch() {
  const vars = useStore((s) => s.vars);
  const nodes = useStore((s) => s.nodes);
  const select = useStore((s) => s.select);
  const focus = useStore((s) => s.focus);
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState<string | null>(null);

  const q = query.trim().toLowerCase();
  const matches = q ? Object.keys(vars).filter((n) => n.toLowerCase().includes(q)).slice(0, 30) : [];
  useVarValues(matches);

  return (
    <section>
      <h4>条件变量</h4>
      <input
        className="var-search"
        value={query}
        placeholder={`搜索 ${Object.keys(vars).length} 个条件里用到的变量`}
        onChange={(e) => setQuery(e.target.value)}
      />
      {matches.map((n) => (
        <div key={n} className="var-item">
          <VarRow name={n} />
          <button className="link small" onClick={() => setOpen(open === n ? null : n)}>
            在 {vars[n].length} 个节点被判断
          </button>
          {open === n &&
            vars[n].map((k) => (
              <button
                key={k}
                className="side-link"
                onClick={() => {
                  select(k);
                  focus(k);
                }}
              >
                {nodes[k]?.title ?? k}
              </button>
            ))}
        </div>
      ))}
    </section>
  );
}
