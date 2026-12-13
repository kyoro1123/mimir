// The game library: Ren'Py games the user has added, persisted across runs.
//
//     <data>/library.json   {"games": [{root, name, added, opened}], "last": root}

import { resolve } from "@tauri-apps/api/path";
import { exists } from "@tauri-apps/plugin-fs";
import { baseName, dataRoot, join, readJson, writeJson } from "./files";
import { t } from "../i18n";

type GameRecord = { root: string; name: string; added: number; opened: number };
type Data = { games: GameRecord[]; last: string | null };

/** The game folder (the one holding game/); its game/ subfolder works too. */
async function findGameRoot(path: string): Promise<string> {
  const p = await resolve(path.trim());
  for (const cand of [p, await resolve(p, "..")]) {
    if (await exists(join(cand, "game"))) return cand;
  }
  throw new Error(t("error.notRenpy", { path: p }));
}

export class Library {
  private constructor(
    private path: string,
    private data: Data,
  ) {}

  static async load(): Promise<Library> {
    const path = join(await dataRoot, "library.json");
    const data = (await readJson<Partial<Data>>(path)) ?? {};
    return new Library(path, { games: data.games ?? [], last: data.last ?? null });
  }

  private save = () => writeJson(this.path, this.data);

  /** Most recently opened first. */
  get games(): GameRecord[] {
    return [...this.data.games].sort((a, b) => (b.opened ?? 0) - (a.opened ?? 0));
  }

  get last(): string | null {
    return this.data.last;
  }

  get(root: string): GameRecord | undefined {
    return this.data.games.find((g) => g.root === root);
  }

  async add(path: string): Promise<GameRecord> {
    const root = await findGameRoot(path);
    let entry = this.get(root);
    if (!entry) {
      entry = { root, name: baseName(root), added: Date.now() / 1000, opened: 0 };
      this.data.games.push(entry);
      await this.save();
    }
    return entry;
  }

  async opened(root: string, name: string): Promise<void> {
    const entry = this.get(root);
    if (!entry) return;
    entry.opened = Date.now() / 1000;
    entry.name = name;
    this.data.last = root;
    await this.save();
  }

  async remove(root: string): Promise<void> {
    this.data.games = this.data.games.filter((g) => g.root !== root);
    if (this.data.last === root) this.data.last = null;
    await this.save();
  }
}
