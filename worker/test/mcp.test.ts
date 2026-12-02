import { createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { createApp } from "../src/app";
import { EMAIL, makeEnv, resolveKey, signToken } from "./helpers";

const app = createApp({ resolveKey });
const URL_MCP = "https://review-hub.example.workers.dev/mcp";

async function rpc(method: string, params: unknown, token?: string) {
  const ctx = createExecutionContext();
  const res = await app.request(
    URL_MCP,
    {
      method: "POST",
      headers: {
        host: "review-hub.example.workers.dev",
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
        ...(token ? { "cf-access-jwt-assertion": token } : {}),
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    },
    makeEnv(),
    ctx,
  );
  await waitOnExecutionContext(ctx);
  return res;
}

/** JSON でも SSE でも、最初の JSON-RPC メッセージを取り出す */
interface RpcMessage {
  result: {
    serverInfo: { name: string };
    tools: { name: string }[];
    content: { type: string; text: string }[];
  };
}

async function readMessage(res: Response): Promise<RpcMessage> {
  const text = await res.text();
  if (res.headers.get("content-type")?.includes("text/event-stream")) {
    const line = text.split("\n").find((l) => l.startsWith("data:"));
    return JSON.parse((line ?? "").slice(5));
  }
  return JSON.parse(text);
}

const INIT_PARAMS = {
  protocolVersion: "2025-06-18",
  capabilities: {},
  clientInfo: { name: "test-client", version: "0.0.0" },
};

describe("MCP (/mcp)", () => {
  it("トークンがなければ拒否する", async () => {
    const res = await rpc("initialize", INIT_PARAMS);
    expect(res.status).toBe(401);
  });

  it("initialize に応答する", async () => {
    const res = await rpc("initialize", INIT_PARAMS, await signToken());
    expect(res.status).toBe(200);
    const message = await readMessage(res);
    expect(message.result.serverInfo.name).toBe("review-hub");
  });

  it("ツール一覧に whoami がある", async () => {
    const res = await rpc("tools/list", {}, await signToken());
    expect(res.status).toBe(200);
    const message = await readMessage(res);
    const names = message.result.tools.map((t) => t.name);
    for (const name of [
      "whoami",
      "submit_cards",
      "get_decisions",
      "list_batches",
      "add_card_image",
      "update_card",
    ]) {
      expect(names).toContain(name);
    }
  });

  it("whoami が認証済みのメールアドレスを返す", async () => {
    const res = await rpc("tools/call", { name: "whoami", arguments: {} }, await signToken());
    expect(res.status).toBe(200);
    const message = await readMessage(res);
    const payload = JSON.parse(message.result.content[0]?.text ?? "");
    expect(payload.email).toBe(EMAIL);
  });
});
