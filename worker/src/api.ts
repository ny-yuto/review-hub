import { Hono } from "hono";
import { ZodError, type z } from "zod";
import {
  decisionInputSchema,
  type ErrorResponse,
  generalNoteInputSchema,
  listBatchesInputSchema,
  type MeResponse,
} from "../../shared/src";
import type { AppEnv } from "./env";
import {
  decideCard,
  exportDecisions,
  getBatch,
  getCard,
  listBatches,
  NotFoundError,
  setGeneralNote,
  undoCard,
} from "./services";

/**
 * HTMLカードを表示するフレームの応答ヘッダー。
 * カード本文はエージェントが生成した信頼できない入力として扱う。
 * - 外部への通信をすべて禁止し、インラインのスタイルとスクリプト、data: の画像だけを許可する。
 * - CSP の sandbox により、iframe の sandbox 属性なしで直接開かれた場合でも
 *   別オリジン扱いになり、ハブの Cookie や API には触れられない。
 */
export const FRAME_HEADERS: Record<string, string> = {
  "content-type": "text/html; charset=utf-8",
  "content-security-policy": [
    "default-src 'none'",
    "style-src 'unsafe-inline'",
    "script-src 'unsafe-inline'",
    "img-src data:",
    "font-src data:",
    "media-src data:",
    "connect-src 'none'",
    "form-action 'none'",
    "base-uri 'none'",
    "frame-ancestors 'self'",
    "sandbox allow-scripts",
  ].join("; "),
  "x-content-type-options": "nosniff",
  "referrer-policy": "no-referrer",
  "cache-control": "private, no-store",
};

export function formatZodError(error: ZodError): ErrorResponse {
  return {
    error: "入力が正しくありません",
    issues: error.issues.map((issue) => ({
      path: issue.path.join("."),
      message: issue.message,
    })),
  };
}

async function parseBody<T extends z.ZodType>(request: Request, schema: T): Promise<z.infer<T>> {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    body = undefined;
  }
  return schema.parse(body);
}

export const api = new Hono<AppEnv>();

api.onError((error, c) => {
  if (error instanceof ZodError) return c.json(formatZodError(error), 400);
  if (error instanceof NotFoundError) return c.json({ error: error.message }, 404);
  console.error(error);
  return c.json({ error: "サーバーでエラーが発生しました" }, 500);
});

api.get("/me", (c) => c.json({ email: c.get("email") } satisfies MeResponse));

api.get("/batches", async (c) => {
  const query = listBatchesInputSchema.parse({
    repo: c.req.query("repo") || undefined,
    status: c.req.query("status") || undefined,
    limit: c.req.query("limit") || undefined,
  });
  return c.json({ batches: await listBatches(c.env.DB, query) });
});

api.get("/batches/:id", async (c) => c.json(await getBatch(c.env.DB, c.req.param("id"))));

api.put("/batches/:id/note", async (c) => {
  const input = await parseBody(c.req.raw, generalNoteInputSchema);
  return c.json(await setGeneralNote(c.env.DB, c.req.param("id"), input.general_note));
});

api.get("/batches/:id/export", async (c) =>
  c.json(await exportDecisions(c.env.DB, c.req.param("id"))),
);

api.post("/cards/:id/decision", async (c) => {
  const input = await parseBody(c.req.raw, decisionInputSchema);
  return c.json(await decideCard(c.env.DB, c.req.param("id"), input));
});

api.post("/cards/:id/undo", async (c) => c.json(await undoCard(c.env.DB, c.req.param("id"))));

api.get("/cards/:id/frame", async (c) => {
  const card = await getCard(c.env.DB, c.req.param("id"));
  if (card.kind !== "html" || card.body === null) {
    throw new NotFoundError("このカードには HTML の本文がありません");
  }
  return new Response(card.body, { headers: FRAME_HEADERS });
});

api.all("*", (c) => c.json({ error: "Not Found" }, 404));
