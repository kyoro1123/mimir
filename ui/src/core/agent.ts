// The in-game agent's HTTP API on localhost, token-protected. Requests go
// through the Tauri http plugin: the page itself may not call another origin.

import { fetch } from "@tauri-apps/plugin-http";
import type { AgentInfo } from "./project";

type Query = Record<string, string | string[]>;

export class Agent {
  constructor(private info: AgentInfo) {}

  private request(path: string, init: RequestInit & { query?: Query; timeout?: number } = {}): Promise<Response> {
    const url = new URL(path, `http://127.0.0.1:${this.info.port}`);
    for (const [k, v] of Object.entries(init.query ?? {})) for (const x of [v].flat()) url.searchParams.append(k, x);
    const ms = init.timeout ?? 30_000; // 0: no time limit
    return fetch(url, {
      ...init,
      headers: { "X-Mimir-Token": this.info.token, "Content-Type": "application/json" },
      signal: init.signal ?? (ms ? AbortSignal.timeout(ms) : undefined),
    });
  }

  async get<T>(path: string, query?: Query, timeout?: number): Promise<T> {
    const r = await this.request(path, { query, timeout });
    if (!r.ok) {
      const body = (await r.json().catch(() => ({}))) as { error?: string };
      throw new Error(body.error ?? `agent error ${r.status}`);
    }
    return r.json() as Promise<T>;
  }

  async bytes(path: string, query?: Query, timeout?: number): Promise<Uint8Array<ArrayBuffer>> {
    const r = await this.request(path, { query, timeout });
    if (!r.ok) throw new Error(`agent error ${r.status}`);
    return new Uint8Array(await r.arrayBuffer());
  }

  async post(path: string, body: unknown): Promise<void> {
    const r = await this.request(path, { method: "POST", body: JSON.stringify(body) });
    if (!r.ok) throw new Error(`agent error ${r.status}`);
  }

  /** The agent's event stream (server-sent events), until it ends or `signal` aborts. */
  async events(signal: AbortSignal, onEvent: (evt: Record<string, unknown>) => Promise<void>): Promise<void> {
    const r = await this.request("/events", { signal, timeout: 0 });
    const reader = r.body!.pipeThrough(new TextDecoderStream()).getReader();
    let buf = "";
    for (;;) {
      const { value, done } = await reader.read();
      if (done) return;
      buf += value;
      const lines = buf.split("\n");
      buf = lines.pop()!;
      for (const line of lines) if (line.startsWith("data: ")) await onEvent(JSON.parse(line.slice(6)));
    }
  }
}
