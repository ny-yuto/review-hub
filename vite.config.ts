import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// `pnpm dev` では wrangler dev (8787) が API と MCP を、Vite (5173) が PWA を配信する。
export default defineConfig({
  root: "web",
  plugins: [react()],
  build: {
    outDir: "dist",
    emptyOutDir: true,
    rolldownOptions: {
      output: {
        // 1つのファイルが大きくなりすぎないよう、React とそれ以外の依存を分ける。
        // 依存は更新が少ないので、アプリのコードを変えてもブラウザのキャッシュが効く。
        codeSplitting: {
          groups: [
            {
              name: "react",
              test: /node_modules[\\/](react|react-dom|scheduler)[\\/]/,
              priority: 2,
            },
            { name: "vendor", test: /node_modules[\\/]/, priority: 1 },
          ],
        },
      },
    },
  },
  server: {
    proxy: {
      "/api": "http://localhost:8787",
      "/mcp": "http://localhost:8787",
    },
  },
});
