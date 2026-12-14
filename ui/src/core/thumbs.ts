// Thumbnails of game images, cached as WebP and shown through the asset
// protocol. The image comes from the running game (its archives included); the
// page's own decoder scales and encodes it.

import { convertFileSrc } from "@tauri-apps/api/core";
import { mkdir, readDir, writeFile } from "@tauri-apps/plugin-fs";
import type { Agent } from "./agent";
import { join, sha1 } from "./files";

const IMAGE_EXT = [".png", ".jpg", ".jpeg", ".webp", ".avif", ".bmp", ".gif", ".tga"];
const MAX_AT_ONCE = 4;

let running = 0;
const waiting: (() => void)[] = [];

async function limited<T>(job: () => Promise<T>): Promise<T> {
  if (running >= MAX_AT_ONCE) await new Promise<void>((r) => waiting.push(r));
  running++;
  try {
    return await job();
  } finally {
    running--;
    waiting.shift()?.();
  }
}

async function scale(data: Uint8Array<ArrayBuffer>, width: number): Promise<Uint8Array<ArrayBuffer>> {
  const bmp = await createImageBitmap(new Blob([data]));
  const w = Math.min(width, bmp.width);
  const h = Math.max(1, Math.round((bmp.height * w) / bmp.width));
  const canvas = new OffscreenCanvas(w, h);
  const ctx = canvas.getContext("2d")!;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(bmp, 0, 0, w, h);
  bmp.close();
  const blob = await canvas.convertToBlob({ type: "image/webp", quality: 0.82 });
  return new Uint8Array(await blob.arrayBuffer());
}

// A big story mounts and unmounts hundreds of cards while the canvas moves:
// each thumbnail is looked up once, and the cache folder is listed once, so
// showing a card again costs no call to the file system.
const urls = new Map<string, Promise<string>>();
const listed = new Map<string, Promise<Set<string>>>();

function cachedNames(dir: string): Promise<Set<string>> {
  let names = listed.get(dir);
  if (!names) {
    names = readDir(dir).then((es) => new Set(es.map((e) => e.name)), () => new Set<string>());
    listed.set(dir, names);
  }
  return names;
}

/** Forget what is known of the thumbnails in `dir`: its files are gone. */
export function forgetThumbs(dir: string): void {
  listed.delete(dir);
  for (const key of urls.keys()) if (key.startsWith(`${dir}|`)) urls.delete(key);
}

/** A URL for the thumbnail of a game image `width` pixels wide (at most). */
export function thumbnail(dir: string, file: string, width: number, agent: Agent | null): Promise<string> {
  const key = `${dir}|${file}|${width}`;
  let url = urls.get(key);
  if (!url) {
    url = make(dir, file, width, agent);
    urls.set(key, url);
    url.catch(() => urls.delete(key)); // not made yet: try again, say once the game runs
  }
  return url;
}

async function make(dir: string, file: string, width: number, agent: Agent | null): Promise<string> {
  const name = `${(await sha1(file)).slice(0, 16)}-${width}.webp`;
  const names = await cachedNames(dir);
  if (!names.has(name)) {
    if (!IMAGE_EXT.some((ext) => file.toLowerCase().endsWith(ext))) throw new Error("not an image");
    if (!agent) throw new Error("not cached and the game is not running");
    const data = await limited(async () => scale(await agent.bytes("/file", { p: file }, 60_000), width));
    await mkdir(dir, { recursive: true });
    await writeFile(join(dir, name), data);
    names.add(name);
  }
  return convertFileSrc(join(dir, name));
}
