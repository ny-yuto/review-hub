import { describe, expect, it } from "vitest";
import { createApp } from "../src/app";
import { normalizeIssuer } from "../src/auth";
import { EMAIL, makeEnv, resolveKey, signToken } from "./helpers";

const app = createApp({ resolveKey });
const BASE = "https://review-hub.example.workers.dev";

function get(path: string, token?: string, env = makeEnv()) {
  return app.request(
    `${BASE}${path}`,
    { headers: token ? { "cf-access-jwt-assertion": token } : {} },
    env,
  );
}

describe("認証", () => {
  it("有効な Access JWT なら通す", async () => {
    const res = await get("/api/me", await signToken());
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ email: EMAIL });
  });

  it("メールアドレスの大文字小文字は区別しない", async () => {
    const res = await get("/api/me", await signToken({ email: "Owner@Example.com" }));
    expect(res.status).toBe(200);
  });

  it.each(["/api/me", "/mcp", "/", "/index.html", "/api/unknown"])(
    "トークンがなければ %s を拒否する",
    async (path) => {
      const res = await get(path);
      expect(res.status).toBe(401);
    },
  );

  it("許可していないメールアドレスを拒否する", async () => {
    const res = await get("/api/me", await signToken({ email: "other@example.com" }));
    expect(res.status).toBe(403);
  });

  it("AUD が違うトークンを拒否する", async () => {
    const res = await get("/api/me", await signToken({ aud: "another-app" }));
    expect(res.status).toBe(403);
  });

  it("発行者が違うトークンを拒否する", async () => {
    const res = await get("/api/me", await signToken({ iss: "https://evil.cloudflareaccess.com" }));
    expect(res.status).toBe(403);
  });

  it("期限切れのトークンを拒否する", async () => {
    const res = await get("/api/me", await signToken({ expiresIn: "-1m" }));
    expect(res.status).toBe(403);
  });

  it("署名のないでたらめなトークンを拒否する", async () => {
    const res = await get("/api/me", "not-a-jwt");
    expect(res.status).toBe(403);
  });

  it("設定が欠けていれば有効なトークンでも通さない", async () => {
    const token = await signToken();
    for (const key of ["ACCESS_TEAM_DOMAIN", "ACCESS_AUD", "ALLOWED_EMAIL"] as const) {
      const res = await get("/api/me", token, makeEnv({ [key]: undefined }));
      expect(res.status).toBe(503);
    }
  });

  it("開発用バイパスは本番のホスト名では効かない", async () => {
    const res = await get("/api/me", undefined, makeEnv({ DEV_AUTH_EMAIL: "dev@example.com" }));
    expect(res.status).toBe(401);
  });

  it("開発用バイパスは localhost でだけ効く", async () => {
    const res = await app.request(
      "http://localhost:8787/api/me",
      {},
      makeEnv({ DEV_AUTH_EMAIL: "dev@example.com" }),
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ email: "dev@example.com" });
  });

  it("認証済みなら静的アセットを返す", async () => {
    const res = await get("/", await signToken());
    expect(res.status).toBe(200);
    expect(await res.text()).toContain("<title>app</title>");
  });

  it("未定義の API は 404 を返す", async () => {
    const res = await get("/api/unknown", await signToken());
    expect(res.status).toBe(404);
  });
});

describe("normalizeIssuer", () => {
  it.each([
    ["my-team", "https://my-team.cloudflareaccess.com"],
    ["my-team.cloudflareaccess.com", "https://my-team.cloudflareaccess.com"],
    ["https://my-team.cloudflareaccess.com/", "https://my-team.cloudflareaccess.com"],
  ])("%s を正規化する", (input, expected) => {
    expect(normalizeIssuer(input)).toBe(expected);
  });
});
