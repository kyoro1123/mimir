// vitest: core/ on Node instead of Tauri (see tauri.ts).
import { vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => import("./tauri"));
vi.mock("@tauri-apps/api/path", () => import("./tauri"));
vi.mock("@tauri-apps/plugin-fs", () => import("./tauri"));
