import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// `pnpm dev` では wrangler dev (8787) が API と MCP を、Vite (5173) が PWA を配信する。
export default defineConfig({
  root: "web",
  plugins: [react()],
  build: {
    outDir: "dist",
    emptyOutDir: true,
  },
  server: {
    proxy: {
      "/api": "http://localhost:8787",
      "/mcp": "http://localhost:8787",
    },
  },
});
