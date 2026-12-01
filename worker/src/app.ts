import { Hono } from "hono";
import { api } from "./api";
import { authenticate, type KeyResolver, remoteKeyResolver } from "./auth";
import type { AppEnv } from "./env";
import { mcpHandler, mcpUser } from "./mcp";

export interface AppOptions {
  /** テストで署名鍵を差し替えるためのフック */
  resolveKey?: KeyResolver;
}

export function createApp(options: AppOptions = {}) {
  const resolveKey = options.resolveKey ?? remoteKeyResolver;
  const app = new Hono<AppEnv>();

  // 未認証で到達できる経路を作らないため、すべてのルートの前で認証する。
  app.use("*", async (c, next) => {
    const result = await authenticate(c.req.raw, c.env, resolveKey);
    if (!result.ok) {
      return c.json({ error: result.error }, result.status);
    }
    c.set("email", result.email);
    await next();
  });

  app.all("/mcp", (c) => {
    // Hono の ExecutionContext 型はランタイムの型より狭いが、実体は同じオブジェクト。
    const ctx = c.executionCtx as unknown as ExecutionContext;
    const user = { email: c.get("email"), origin: new URL(c.req.url).origin };
    return mcpUser.run(user, () => mcpHandler(c.req.raw, c.env, ctx));
  });

  app.route("/api", api);

  // それ以外は PWA の静的アセット（SPA フォールバックつき）。
  app.all("*", (c) => c.env.ASSETS.fetch(c.req.raw));

  return app;
}
