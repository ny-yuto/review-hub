import { AsyncLocalStorage } from "node:async_hooks";
import { McpServer } from "@modelcontextprotocol/server";
import { createMcpHandler } from "agents/mcp/server";

/** 認証済みの利用者。Worker 側の認証ミドルウェアが設定し、ツールから参照する。 */
export const mcpUser = new AsyncLocalStorage<{ email: string }>();

function createServer(): McpServer {
  const server = new McpServer({ name: "review-hub", version: "0.0.0" });

  // フェーズ0の疎通確認用ツール。フェーズ1で submit_cards などに置き換える。
  server.registerTool(
    "whoami",
    {
      description:
        "Review Hub への接続確認用。認証済みの利用者のメールアドレスとサーバー時刻を返す。",
    },
    async () => ({
      content: [
        {
          type: "text",
          text: JSON.stringify({
            email: mcpUser.getStore()?.email ?? null,
            server_time: new Date().toISOString(),
          }),
        },
      ],
    }),
  );

  return server;
}

/** Streamable HTTP（ステートレス）の MCP ハンドラー。/mcp を処理する。 */
export const mcpHandler = createMcpHandler(createServer, { route: "/mcp" });
