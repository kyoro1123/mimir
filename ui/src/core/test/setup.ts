// vitest: core/ on Node instead of Tauri (see tauri.ts).
import { vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => import("./tauri"));
vi.mock("@tauri-apps/api/path", () => import("./tauri"));
vi.mock("@tauri-apps/plugin-fs", () => import("./tauri"));

// The page's storage, for the interface language (i18n.ts).
const stored = new Map<string, string>();
globalThis.localStorage = {
  getItem: (k: string) => stored.get(k) ?? null,
  setItem: (k: string, v: string) => void stored.set(k, v),
} as Storage;
