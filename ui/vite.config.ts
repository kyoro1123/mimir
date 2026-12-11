import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// In development the UI runs on Vite and proxies the API to Mimir Core.
export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    proxy: {
      "/api": { target: "http://127.0.0.1:47900", ws: true },
    },
  },
});
