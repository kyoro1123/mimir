// Text as the player reads it.

/** Without Ren'Py's text tags (`{w=0.5}`, `{b}…{/b}`); `{{` is a brace. */
export function plain(s: string): string {
  return s.replace(/\{\{|\{[^{}]*\}/g, (m) => (m === "{{" ? "{" : ""));
}

export function truncate(s: string, n: number): string {
  return s.length > n ? s.slice(0, n - 1) + "…" : s;
}
