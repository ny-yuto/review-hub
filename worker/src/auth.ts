import { createRemoteJWKSet, type JWTVerifyGetKey, jwtVerify } from "jose";
import type { Bindings } from "./env";

/**
 * Cloudflare Access が付与する JWT（Cf-Access-Jwt-Assertion）を検証する。
 *
 * ブラウザからのアクセスも、Managed OAuth 経由の MCP クライアントからのアクセスも、
 * Access を通過した時点で同じ形式の JWT がこのヘッダーに載って届く。
 * そのため UI・/api・/mcp のすべてをこの1か所で認証する。
 */

export type AuthResult =
  | { ok: true; email: string }
  | { ok: false; status: 401 | 403 | 503; error: string };

/** チームドメイン（https://xxx.cloudflareaccess.com）から署名鍵の取得関数を作る */
export type KeyResolver = (issuer: string) => JWTVerifyGetKey;

const remoteJwksCache = new Map<string, JWTVerifyGetKey>();

export const remoteKeyResolver: KeyResolver = (issuer) => {
  let jwks = remoteJwksCache.get(issuer);
  if (!jwks) {
    jwks = createRemoteJWKSet(new URL(`${issuer}/cdn-cgi/access/certs`));
    remoteJwksCache.set(issuer, jwks);
  }
  return jwks;
};

/** "team" / "team.cloudflareaccess.com" / "https://team.cloudflareaccess.com/" を発行者URLに正規化する */
export function normalizeIssuer(teamDomain: string): string {
  let host = teamDomain
    .trim()
    .replace(/^https?:\/\//, "")
    .replace(/\/+$/, "");
  if (!host.includes(".")) host = `${host}.cloudflareaccess.com`;
  return `https://${host}`;
}

const LOCAL_HOSTNAMES = new Set(["localhost", "127.0.0.1", "[::1]"]);

export async function authenticate(
  request: Request,
  env: Bindings,
  resolveKey: KeyResolver = remoteKeyResolver,
): Promise<AuthResult> {
  // ローカル開発専用のバイパス。本番のホスト名では決して有効にならない。
  if (env.DEV_AUTH_EMAIL && LOCAL_HOSTNAMES.has(new URL(request.url).hostname)) {
    return { ok: true, email: env.DEV_AUTH_EMAIL.toLowerCase() };
  }

  // 設定が欠けている場合は、誰も通さない（フェイルクローズ）。
  if (!env.ACCESS_TEAM_DOMAIN || !env.ACCESS_AUD || !env.ALLOWED_EMAIL) {
    return {
      ok: false,
      status: 503,
      error:
        "認証が未設定です。ACCESS_TEAM_DOMAIN / ACCESS_AUD / ALLOWED_EMAIL を設定してください。",
    };
  }

  const token = request.headers.get("cf-access-jwt-assertion");
  if (!token) {
    return { ok: false, status: 401, error: "Cloudflare Access の認証が必要です。" };
  }

  const issuer = normalizeIssuer(env.ACCESS_TEAM_DOMAIN);
  let email: unknown;
  try {
    const { payload } = await jwtVerify(token, resolveKey(issuer), {
      issuer,
      audience: env.ACCESS_AUD,
    });
    email = payload.email;
  } catch {
    return { ok: false, status: 403, error: "Access トークンを検証できませんでした。" };
  }

  if (typeof email !== "string" || email.toLowerCase() !== env.ALLOWED_EMAIL.trim().toLowerCase()) {
    return { ok: false, status: 403, error: "このアカウントには利用が許可されていません。" };
  }
  return { ok: true, email: email.toLowerCase() };
}
