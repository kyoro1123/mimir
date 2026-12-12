// Builds the story graph off the page's thread: a big game takes seconds.

import { parseExport } from "./export";
import { buildStory } from "./story";

self.onmessage = async (e: MessageEvent<Uint8Array<ArrayBuffer>>) => {
  const ex = await parseExport(e.data);
  self.postMessage({ graph: buildStory(ex), game: ex.game ?? {}, agent: ex.agent ?? null });
};
