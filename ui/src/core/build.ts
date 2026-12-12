// Export (gzip) -> story graph, in a worker that ends with the job, so the
// parsed export never stays in memory.

import type { Export } from "./export";
import type { StoryGraph } from "./graph";

export type Built = { graph: StoryGraph; game: NonNullable<Export["game"]>; agent: string | null };

export function buildInWorker(gz: Uint8Array<ArrayBuffer>): Promise<Built> {
  const worker = new Worker(new URL("./build.worker.ts", import.meta.url), { type: "module" });
  return new Promise<Built>((resolve, reject) => {
    worker.onmessage = (e: MessageEvent<Built>) => resolve(e.data);
    worker.onerror = (e) => reject(new Error(e.message));
    worker.postMessage(gz);
  }).finally(() => worker.terminate());
}
