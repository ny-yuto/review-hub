import { env } from "cloudflare:workers";
import { AsyncLocalStorage } from "node:async_hooks";
import { McpServer } from "@modelcontextprotocol/server";
import { createMcpHandler } from "agents/mcp/server";
import { type ZodError, z } from "zod";
import {
  cardInputShape,
  getDecisionsInputSchema,
  getDecisionsShape,
  LIMITS,
  listBatchesInputSchema,
  listBatchesShape,
  REJECT_REASONS,
  submitCardsInputSchema,
  submitCardsShape,
} from "../../shared/src";
import { formatZodError } from "./api";
import type { Bindings } from "./env";
import { getDecisions, listBatches, NotFoundError, submitCards } from "./services";

/** 認証済みの利用者とリクエストのオリジン。Worker 側の認証ミドルウェアが設定し、ツールから参照する。 */
export const mcpUser = new AsyncLocalStorage<{ email: string; origin: string }>();

const db = () => (env as unknown as Bindings).DB;

const ok = (value: unknown) => ({
  content: [{ type: "text" as const, text: JSON.stringify(value, null, 2) }],
});

const fail = (message: string) => ({
  isError: true,
  content: [{ type: "text" as const, text: message }],
});

const invalid = (error: ZodError) => {
  const { issues = [] } = formatZodError(error);
  return fail(
    [
      "入力が正しくありません。",
      ...issues.map((issue) => `- ${issue.path || "(全体)"}: ${issue.message}`),
    ].join("\n"),
  );
};

const REASON_LIST = REJECT_REASONS.map((r) => `${r.code}（${r.label}）`).join("、");

const SUBMIT_CARDS_DESCRIPTION = `人間の目で見ないと判断できない成果物（UIの見た目、画面構成、文言、図やデータの形など）を、スマホでレビューしてもらうためのカードとして投稿する。バッチを1つ作り、batch_id、レビュー画面のURL、各カードの card_id を返す。

カードの作り方:
- 1カード1論点。1枚のカードで問う判断は1つだけにする。「ヘッダーの配置」と「ボタンの文言」は別のカードに分ける。
- question は、はい／いいえで答えられる1文にし、何を見て判断してほしいかを具体的に書く。例:「一覧の列の並びは 見積番号→顧客→金額→状態 でよいか」
- カードは自己完結させる。前のカードやチャットの文脈を前提にしない。
- テストや型検査で確かめられることはカードにしない。
- 1バッチは5〜20枚が目安（上限${LIMITS.maxCards}枚）。
- APIキー、本番の個人情報、顧客の実データを含めない。必要ならダミーデータに置き換える。

kind と body:
- html: body に自己完結したHTMLを入れる。幅390px前後のスマホ画面で崩れないこと。外部のCSS・スクリプト・画像は読み込めないので、スタイルはインラインで書き、画像は data: URL にする。
- text: body に Markdown を入れる。
- image: body は付けない。画像を送る add_card_image は未実装のため、現時点では html か text を使う。
- body は${LIMITS.maxBodyBytes / 1024}KBまで。

context には、差し戻されたときに自分が直す場所を特定するための手がかり（関連ファイルのパス、コンポーネント名、コミットなど）を入れる。差し戻し時にそのまま返ってくる。`;

const GET_DECISIONS_DESCRIPTION = `投稿したカードに対するユーザーの判定を取得する。ユーザーに「レビュー反映して」と言われたときに呼ぶ。

- batch_id を指定するとそのバッチ、省略すると repo の未取得バッチのうち最新のものを返す。どちらかは必須。
- rejected（差し戻し）の各カードには、理由コード reasons、自由記述の指示 note、投稿時の context が入る。reasons と note に従って直し、直した分だけを新しいバッチとして submit_cards で再投稿する。承認済み（approved）のカードは再投稿しない。
- general_note はバッチ全体への指示。
- 未判定のカードが残っていても返す。summary.pending が0でなければ、ユーザーの判定がまだ途中。
- 全カードが判定済みのバッチは、取得した時点で取得済み（delivered）になり、次回の「未取得の最新」には出てこない。取得済みにしたくない場合は mark_delivered に false を渡す。

理由コード: ${REASON_LIST}`;

function createServer(): McpServer {
  const server = new McpServer({ name: "review-hub", version: "0.1.0" });

  server.registerTool(
    "whoami",
    {
      description:
        "Review Hub への接続確認用。認証済みの利用者のメールアドレスとサーバー時刻を返す。",
    },
    async () =>
      ok({
        email: mcpUser.getStore()?.email ?? null,
        server_time: new Date().toISOString(),
      }),
  );

  server.registerTool(
    "submit_cards",
    {
      description: SUBMIT_CARDS_DESCRIPTION,
      inputSchema: {
        repo: submitCardsShape.repo.describe(
          "リポジトリ。owner/repo の形式、またはリポジトリ名。get_decisions で同じ値を使う",
        ),
        branch: submitCardsShape.branch.describe("作業ブランチ"),
        title: submitCardsShape.title.describe("バッチの見出し。例:「見積一覧画面の実装」"),
        summary: submitCardsShape.summary.describe("何をやったかを1〜2文で"),
        cards: z
          .array(
            z.object({
              title: cardInputShape.title.describe("カードの見出し"),
              question: cardInputShape.question.describe(
                "何を見て判断してほしいか。はい／いいえで答えられる1文。問う判断は1つだけ",
              ),
              kind: cardInputShape.kind.describe("html / image / text"),
              body: cardInputShape.body.describe(
                "html は自己完結HTML、text は Markdown。image では付けない",
              ),
              context: cardInputShape.context.describe(
                "修正の手がかり。例: { files: [...], component: ..., commit: ... }",
              ),
            }),
          )
          .describe(`カードの配列。1〜${LIMITS.maxCards}件`),
      },
    },
    async (args) => {
      const parsed = submitCardsInputSchema.safeParse(args);
      if (!parsed.success) return invalid(parsed.error);
      const origin = mcpUser.getStore()?.origin ?? "";
      return ok(await submitCards(db(), parsed.data, origin));
    },
  );

  server.registerTool(
    "get_decisions",
    {
      description: GET_DECISIONS_DESCRIPTION,
      inputSchema: {
        batch_id: getDecisionsShape.batch_id.describe("submit_cards が返した batch_id"),
        repo: getDecisionsShape.repo.describe("submit_cards に渡したのと同じ repo"),
        mark_delivered: getDecisionsShape.mark_delivered.describe(
          "全カード判定済みのバッチを取得済みにするか。既定は true",
        ),
      },
    },
    async (args) => {
      const parsed = getDecisionsInputSchema.safeParse(args);
      if (!parsed.success) return invalid(parsed.error);
      try {
        const decisions = await getDecisions(db(), parsed.data);
        if (!decisions) {
          return ok({
            batch_id: null,
            message: `repo「${parsed.data.repo}」に未取得のバッチはありません。`,
          });
        }
        return ok(decisions);
      } catch (error) {
        if (error instanceof NotFoundError) return fail(error.message);
        throw error;
      }
    },
  );

  server.registerTool(
    "list_batches",
    {
      description:
        "投稿済みのバッチの一覧を、各状態のカード件数（pending / approved / rejected / skipped）つきで返す。バッチの状態は open（未判定あり）、completed（全カード判定済み）、delivered（判定を取得済み）。",
      inputSchema: {
        repo: listBatchesShape.repo.describe("このリポジトリのバッチだけに絞る"),
        status: listBatchesShape.status.describe("open / completed / delivered で絞る"),
        limit: z.number().int().min(1).max(100).optional().describe("最大件数。既定は50"),
      },
    },
    async (args) => {
      const parsed = listBatchesInputSchema.safeParse(args);
      if (!parsed.success) return invalid(parsed.error);
      const batches = await listBatches(db(), parsed.data);
      return ok({
        batches: batches.map((batch) => ({
          batch_id: batch.id,
          repo: batch.repo,
          branch: batch.branch,
          title: batch.title,
          status: batch.status,
          created_at: batch.created_at,
          card_count: batch.card_count,
          counts: batch.counts,
        })),
      });
    },
  );

  return server;
}

/** Streamable HTTP（ステートレス）の MCP ハンドラー。/mcp を処理する。 */
export const mcpHandler = createMcpHandler(createServer, { route: "/mcp" });
