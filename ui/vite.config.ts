import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";

// The page of the Tauri app (`npm run tauri dev`). It embeds the agent from ../agent.
export default defineConfig({
  plugins: [react()],
  clearScreen: false,
  server: { port: 5173, strictPort: true, fs: { allow: [".."] } },
  test: { setupFiles: ["src/core/test/setup.ts"] },
});
