// Types and calls for the Mimir Core API.

export type Media = { name: string; kind: "image" | "movie"; file: string; scene?: boolean; inherited?: boolean };

/** One branch decision on the way out of a node. `cond`: what must hold (null: nothing, or an else branch). */
export type Step = { kind: "choice" | "condition" | "screen"; text: string | null; cond: string | null };

export type OutEdge = {
  to: string | null;
  /** screen: a button of a called screen (map, custom menu) that jumps to the label. */
  kind: "seq" | "jump" | "choice" | "condition" | "call" | "dynamic" | "screen" | "ref" | "shared" | "learned";
  text: string | null;
  cond: string | null;
  steps?: Step[];
};

export type StoryNode = {
  key: string;
  title: string;
  labels: string[];
  root: "start" | "orphan" | "shared" | null;
  lines: number;
  loop: boolean;
  choices: number;
  key_choices: number;
  file: string | null;
  line: number | null;
  /** Scene group id: a contiguous run of related labels in one source file. */
  group: string | null;
  cover: Media | null;
  media: Media[];
  out: OutEdge[];
};

export type SceneGroup = { id: string; title: string; keys: string[] };

export type Beat =
  | { type: "say"; who: string | null; what: string }
  | ({ type: "visual" } & Media)
  | { type: "choice" | "branch"; key?: boolean; items: { text: string | null; cond: string | null; effects: string[]; lines: number; impacts?: Impact[] }[] }
  | { type: "call"; label: string };

export type Impact = { key: string; title: string; var: string };

/** A variable a node tests or changes, and the other nodes that test / change it. */
export type NodeVar = { name: string; readers: string[]; writers: string[] };

export type NodeDetail = StoryNode & { beats: Beat[]; snapshot: boolean; visited: boolean; vars: NodeVar[] };

/** A variable as the game holds it now; `size`: how many children it can expand into. */
/** `saved`: a save keeps it (else it is recomputed by the game and lost on load). */
export type VarValue = { repr: string; type: string; size: number; saved?: boolean };
/** One level down a variable: a list item, dict entry or attribute. `path` is null when it cannot be addressed (set elements). */
export type VarChild = VarValue & { label: string; path: string | null };

export type GameRef = { root: string; name: string };
export type GameEntry = GameRef & { added: number; opened: number; current: boolean };
export type LibraryResponse = { current: string | null; games: GameEntry[]; uninstalled?: string[] };

export type Status = {
  game: GameRef | null;
  connected: boolean;
  status: "waiting" | "exporting" | "ready";
  current: string | null;
  main_menu: boolean;
  tainted: boolean;
  /** Every menu choice can be picked, whatever its condition. */
  unlock: boolean;
};

export type GraphResponse =
  | ({ ready: false } & Status)
  | ({
      ready: true;
      build: { name: string | null; version: string | null; renpy: string | null };
      stats: Record<string, unknown>;
      nodes: StoryNode[];
      groups: SceneGroup[];
      roots: string[];
      visited: string[];
      snapshots: string[];
      favorites: string[];
      watch: string[];
      frozen: Record<string, string>;
    } & Status);

export type LiveMsg =
  | ({ type: "status" } & Status)
  | { type: "pos"; key: string | null }
  | { type: "visited"; keys: string[] }
  | { type: "edge"; from: string; to: string }
  | { type: "snapshot"; key: string }
  | { type: "var"; name: string; value: VarValue | null }
  | { type: "graph" }
  | { type: "frozen"; frozen: Record<string, string> }
  | { type: "game" }
  | { type: "toast"; level: "error" | "info"; text: string };

async function json<T>(r: Response): Promise<T> {
  if (!r.ok) {
    let msg = `${r.status}`;
    try {
      msg = (await r.json()).detail ?? msg;
    } catch {
      /* not json */
    }
    throw new Error(msg);
  }
  return r.json() as Promise<T>;
}

function post<T>(url: string, body: unknown): Promise<T> {
  return fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  }).then((r) => json<T>(r));
}

function put(url: string, body: unknown): Promise<{ ok: boolean }> {
  return fetch(url, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  }).then((r) => json<{ ok: boolean }>(r));
}

export const api = {
  graph: () => fetch("/api/graph").then((r) => json<GraphResponse>(r)),
  node: (key: string) => fetch(`/api/node/${encodeURIComponent(key)}`).then((r) => json<NodeDetail>(r)),
  jump: (key: string, mode: "auto" | "direct" = "auto") =>
    post<{ ok: boolean; via: "snapshot" | "direct" }>("/api/jump", { key, mode }),
  undo: () => post<{ ok: boolean }>("/api/undo", {}),
  games: () => fetch("/api/games").then((r) => json<LibraryResponse>(r)),
  addGame: (root: string) => post<LibraryResponse>("/api/games", { root }),
  openGame: (root: string) => post<LibraryResponse>("/api/games/open", { root }),
  removeGame: (root: string) =>
    fetch(`/api/games?root=${encodeURIComponent(root)}`, { method: "DELETE" }).then((r) => json<LibraryResponse>(r)),
  pickFolder: () => post<{ path: string | null }>("/api/pick-folder", {}),
  setList: (name: "favorites" | "watch", items: string[]) => put(`/api/lists/${name}`, { items }),
  vars: (names: string[]) =>
    fetch(`/api/vars?${new URLSearchParams(names.map((n) => ["n", n]))}`).then((r) => json<Record<string, VarValue>>(r)),
  evalConds: (exprs: string[]) =>
    fetch(`/api/eval?${new URLSearchParams(exprs.map((e) => ["e", e]))}`).then((r) => json<Record<string, boolean | null>>(r)),
  setUnlock: (on: boolean) => put("/api/unlock", { on }),
  setFrozen: (frozen: Record<string, string>) => put("/api/frozen", { frozen }),
  varSearch: (q: string) =>
    fetch(`/api/vars/search?q=${encodeURIComponent(q)}`).then((r) => json<(VarValue & { path: string })[]>(r)),
  varValues: (paths: string[]) => post<Record<string, VarValue | null>>("/api/vars/values", { items: paths }),
  varChildren: (path: string) =>
    fetch(`/api/vars/children?p=${encodeURIComponent(path)}`).then((r) => json<VarChild[]>(r)),
  setVar: (name: string, value: string) => post<{ ok: boolean }>("/api/vars", { name, value }),
  launch: () => post<{ ok: boolean; exe: string }>("/api/launch", {}),
};

export function mediaUrl(file: string, w = 320): string {
  return `/api/media?file=${encodeURIComponent(file)}&w=${w}`;
}

export function connectLive(onMsg: (m: LiveMsg) => void, onOpen: (open: boolean) => void): () => void {
  let ws: WebSocket | null = null;
  let closed = false;
  let timer: number | undefined;
  const open = () => {
    const proto = location.protocol === "https:" ? "wss" : "ws";
    ws = new WebSocket(`${proto}://${location.host}/api/live`);
    ws.onopen = () => onOpen(true);
    ws.onmessage = (e) => onMsg(JSON.parse(e.data) as LiveMsg);
    ws.onclose = () => {
      onOpen(false);
      if (!closed) timer = window.setTimeout(open, 2000);
    };
  };
  open();
  return () => {
    closed = true;
    window.clearTimeout(timer);
    ws?.close();
  };
}
