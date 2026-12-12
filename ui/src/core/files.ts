// Files on this machine (through the Tauri fs plugin), and where Mimir keeps its own.

import { invoke } from "@tauri-apps/api/core";
import { sep } from "@tauri-apps/api/path";
import { exists, readTextFile, rename, writeTextFile } from "@tauri-apps/plugin-fs";

export const join = (...parts: string[]) => parts.join(sep());
export const baseName = (path: string) => path.split(/[\\/]/).pop() ?? path;

/** `data/` beside the exe (portable), else %LOCALAPPDATA%/Mimir. */
export const dataRoot: Promise<string> = invoke<string>("data_dir");

export async function readJson<T>(path: string): Promise<T | null> {
  return (await exists(path)) ? (JSON.parse(await readTextFile(path)) as T) : null;
}

/** Write through a temporary file, so a crash never leaves half a file. */
export async function writeJson(path: string, data: unknown): Promise<void> {
  await writeTextFile(path + ".tmp", JSON.stringify(data, null, 1));
  await rename(path + ".tmp", path);
}

export async function sha1(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-1", new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
