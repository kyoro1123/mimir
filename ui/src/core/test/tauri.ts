/// <reference types="node" />
// The Tauri APIs core/ uses, on Node's own fs: Mimir's file logic runs in vitest.
// The data folder is MIMIR_DATA (a temp folder per test file).

import * as fs from "node:fs/promises";
import * as path from "node:path";

export const sep = () => path.sep;
export const resolve = async (...p: string[]) => path.resolve(...p);
export const invoke = async (cmd: string) => {
  if (cmd !== "data_dir") throw new Error(`no command ${cmd} in tests`);
  await fs.mkdir(process.env.MIMIR_DATA!, { recursive: true });
  return process.env.MIMIR_DATA!;
};

export const exists = (p: string) => fs.access(p).then(() => true, () => false);
export const readTextFile = (p: string) => fs.readFile(p, "utf-8");
export const writeTextFile = (p: string, s: string) => fs.writeFile(p, s);
export const readFile = async (p: string) => new Uint8Array(await fs.readFile(p));
export const writeFile = (p: string, d: Uint8Array) => fs.writeFile(p, d);
export const rename = (a: string, b: string) => fs.rename(a, b);
export const remove = (p: string) => fs.rm(p);
export const mkdir = (p: string, o?: { recursive?: boolean }) => fs.mkdir(p, o).then(() => {});
export const stat = async (p: string) => {
  const s = await fs.stat(p);
  return { size: s.size, mtime: s.mtime };
};
export const readDir = async (p: string) =>
  (await fs.readdir(p, { withFileTypes: true })).map((e) => ({ name: e.name, isFile: e.isFile(), isDirectory: e.isDirectory() }));
