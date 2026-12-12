// Types of what Mimir serves the UI, and the calls (core/app.ts).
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

export type NodeDetail = StoryNode & { beats: Beat[]; snapshot: boolean; visited: boolean };

/**
 * A variable as the game holds it now. `size`: how many children it opens into;
 * `saved`: a save keeps it (else the game recomputes it, and loading resets it).
 */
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
      nodes: StoryNode[];
      groups: SceneGroup[];
      visited: string[];
      snapshots: string[];
      favorites: string[];
      /** Pinned variable paths. */
      watch: string[];
    } & Status);

export type LiveMsg =
  | ({ type: "status" } & Status)
  | { type: "pos"; key: string | null }
  | { type: "visited"; keys: string[] }
  | { type: "edge"; from: string; to: string }
  | { type: "snapshot"; key: string }
  | { type: "var"; name: string; value: VarValue | null }
  | { type: "graph" }
  | { type: "game" }
  | { type: "toast"; level: "error" | "info"; text: string };

export { app as api } from "./core/app";
