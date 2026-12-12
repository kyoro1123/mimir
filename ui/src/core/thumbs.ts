// Thumbnails of game images, cached as WebP and shown through the asset
// protocol. The image comes from the running game (its archives included); the
// page's own decoder scales and encodes it.

import { convertFileSrc } from "@tauri-apps/api/core";
import { exists, mkdir, writeFile } from "@tauri-apps/plugin-fs";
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

/** A URL for the thumbnail of a game image `width` pixels wide (at most). */
export async function thumbnail(dir: string, file: string, width: number, agent: Agent | null): Promise<string> {
  const path = join(dir, `${(await sha1(file)).slice(0, 16)}-${width}.webp`);
  if (!(await exists(path))) {
    if (!IMAGE_EXT.some((ext) => file.toLowerCase().endsWith(ext))) throw new Error("not an image");
    if (!agent) throw new Error("not cached and the game is not running");
    const data = await limited(async () => scale(await agent.bytes("/file", { p: file }, 60_000), width));
    await mkdir(dir, { recursive: true });
    await writeFile(path, data);
  }
  return convertFileSrc(path);
}
