import { env } from "cloudflare:workers";
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT } from "jose";
import type { KeyResolver } from "../src/auth";
import type { Bindings } from "../src/env";

export const TEAM = "test-team.cloudflareaccess.com";
export const ISSUER = `https://${TEAM}`;
export const AUD = "test-aud-tag";
export const EMAIL = "owner@example.com";

const { publicKey, privateKey } = await generateKeyPair("RS256");
const jwk = { ...(await exportJWK(publicKey)), kid: "test-key", alg: "RS256" };
const localJwks = createLocalJWKSet({ keys: [jwk] });

export const resolveKey: KeyResolver = () => localJwks;

export interface TokenOptions {
  email?: string;
  aud?: string;
  iss?: string;
  expiresIn?: string;
}

export async function signToken(options: TokenOptions = {}): Promise<string> {
  return new SignJWT({ email: options.email ?? EMAIL })
    .setProtectedHeader({ alg: "RS256", kid: "test-key" })
    .setIssuer(options.iss ?? ISSUER)
    .setAudience(options.aud ?? AUD)
    .setIssuedAt()
    .setExpirationTime(options.expiresIn ?? "5m")
    .sign(privateKey);
}

export function makeEnv(overrides: Partial<Bindings> = {}): Bindings {
  return {
    ASSETS: {
      fetch: async () => new Response("<!doctype html><title>app</title>"),
    } as unknown as Fetcher,
    DB: (env as unknown as Bindings).DB,
    IMAGES: (env as unknown as Bindings).IMAGES,
    ACCESS_TEAM_DOMAIN: TEAM,
    ACCESS_AUD: AUD,
    ALLOWED_EMAIL: EMAIL,
    ...overrides,
  };
}
