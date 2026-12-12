// The raw agent export (the single source of truth), and small helpers the
// graph passes share.

/** One Ren'Py statement as the agent exports it (fields depend on `t`). */
export type Stmt = {
  t: string;
  n?: string | null; // next statement
  f?: string | null; // source file and line
  l?: number | null;
  target?: string | null; // Jump / Call
  expr?: boolean;
  items?: { text?: string | null; cond?: string | null; b?: string | null }[]; // Menu
  entries?: { cond?: string | null; b?: string | null }[]; // If
  b?: string | null; // While body
  cond?: string | null;
  line?: string | null; // UserStatement
  code?: string | null; // Python
  who?: string | null; // Say
  what?: string | null;
  img?: { name: string; expr?: boolean } | null; // Scene / Show
};

export type Export = {
  schema: number;
  agent?: string;
  game?: { name?: string | null; version?: string | null; renpy?: string | null };
  stmts: Record<string, Stmt>;
  labels: Record<string, string>;
  images?: Record<string, { kind: string; file?: string | null }>;
  screens?: Record<string, { action: string; target: string }[]>;
};

export async function parseExport(gz: Uint8Array<ArrayBuffer>): Promise<Export> {
  const text = await new Response(new Blob([gz]).stream().pipeThrough(new DecompressionStream("gzip"))).text();
  const ex = JSON.parse(text) as Export;
  if (ex.schema !== 1) throw new Error(`unsupported export schema: ${ex.schema}`);
  return ex;
}

/** Own keys only: a label may be called `constructor`. */
export const has = (o: object, k: string) => Object.hasOwn(o, k);

/** String order as Python sorts (they differ only around astral characters). */
export const cmp = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/** The first item with the smallest key. */
export function minBy<T>(items: T[], key: (x: T) => number): T {
  return items.reduce((best, x) => (key(x) < key(best) ? x : best));
}

/** Lines as Python's str.splitlines() cuts them. */
export function splitLines(s: string): string[] {
  const lines = s.split(/\r\n|[\n\r\v\f\x1c-\x1e\x85\u2028\u2029]/);
  if (lines[lines.length - 1] === "") lines.pop(); // a trailing break ends the last line
  return lines;
}
