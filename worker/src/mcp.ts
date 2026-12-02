import { env } from "cloudflare:workers";
import { AsyncLocalStorage } from "node:async_hooks";
import { McpServer } from "@modelcontextprotocol/server";
import { createMcpHandler } from "agents/mcp/server";
import { type ZodError, z } from "zod";
import {
  addCardImageInputSchema,
  addCardImageShape,
  CLARIFY_REASONS,
  cardInputShape,
  getDecisionsInputSchema,
  getDecisionsShape,
  LIMITS,
  listBatchesInputSchema,
  listBatchesShape,
  REJECT_REASONS,
  submitCardsInputSchema,
  submitCardsShape,
  updateCardInputSchema,
  updateCardShape,
} from "../../shared/src";
import { formatZodError } from "./api";
import type { Bindings } from "./env";
import {
  addCardImage,
  getDecisions,
  InvalidInputError,
  listBatches,
  NotFoundError,
  submitCards,
  updateCard,
} from "./services";

/** 認証済みの利用者とリクエストのオリジン。Worker 側の認証ミドルウェアが設定し、ツールから参照する。 */
export const mcpUser = new AsyncLocalStorage<{ email: string; origin: string }>();

const db = () => (env as unknown as Bindings).DB;
const images = () => (env as unknown as Bindings).IMAGES;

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
const CLARIFY_REASON_LIST = CLARIFY_REASONS.map((r) => `${r.code}（${r.label}）`).join("、");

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
- image: スクリーンショットなどの画像を見せるカード。投稿後、返ってきた card_id に対して add_card_image で画像を1枚ずつ送る。画像を送るまで、カードには画像が表示されない。body は任意で、画像の見どころや補足を Markdown で書ける。
- body は${LIMITS.maxBodyBytes / 1024}KBまで。

画像の添付: kind を問わず、どのカードにも add_card_image でスクリーンショットを付けられる。html や text のカードでも、実際の画面を見せたほうが判断しやすいときは slot: attachment で添付する。

context には、差し戻されたときに自分が直す場所を特定するための手がかり（関連ファイルのパス、コンポーネント名、コミットなど）を入れる。差し戻し時にそのまま返ってくる。`;

const ADD_CARD_IMAGE_DESCRIPTION = `カードに画像を付ける。kind が html / text / image のどのカードにも付けられる。submit_cards が返した card_id ごとに、1回の呼び出しで1枚ずつ送る。

- slot: after（省略時の既定）は、カードに表示される本体の画像（現在の状態、変更後）。image のカードには必ず送る。
- slot: before は変更前の画像。既存の画面を変更した場合に送ると、スマホ側で before / after を切り替えて見比べられる。
- slot: attachment は補足の画像。html や text のカードに実際の画面のスクリーンショットを添えるときなどに使う。1カード${LIMITS.maxAttachmentsPerCard}枚まで追加でき、送った順に並ぶ。caption（${LIMITS.maxCaptionLength}文字まで）で何の画像かを書ける。
- image_base64 は画像ファイルの中身を base64 にしたもの。mime は image/png、image/jpeg、image/webp、image/gif のいずれか。
- 1枚は${LIMITS.maxImageBytes / 1024}KBまで（base64 にする前の大きさ）。超える場合は WebP にする、長辺を縮める（スマホで見るので長辺1600px程度で足りる）などして小さくする。
- スマホの縦長の画面で見る。画面全体よりも、確認してほしい部分を切り出したほうが判断しやすい。
- after と before は同じ slot に送り直すと置き換わる。attachment は送るたびに追加される（置き換えたいときは update_card の clear_images で全部消してから送り直す）。
- APIキー、本番の個人情報、顧客の実データが写り込んだ画像は送らない。`;

const GET_DECISIONS_DESCRIPTION = `投稿したカードに対するユーザーの判定を取得する。ユーザーに「レビュー反映して」と言われたときに呼ぶ。

- batch_id を指定するとそのバッチ、省略すると repo の未取得バッチのうち最新のものを返す。どちらかは必須。
- rejected（差し戻し）の各カードには、理由コード reasons、自由記述の指示 note、投稿時の context が入る。reasons と note に従って直し、直した分だけを新しいバッチとして submit_cards で再投稿する。承認済み（approved）のカードは再投稿しない。
- clarify（説明し直し）のカードは、内容の可否ではなく「カードの説明が分かりにくい」という判定。プロダクトのコードは変えない。reasons と note を読み、同じカードを update_card で分かりやすく書き直す（新しいバッチは作らない）。clarify には書き直しに必要な kind、body、has_images、revision、context も入る。
- general_note はバッチ全体への指示。
- 未判定のカードが残っていても返す。summary.pending が0でなければ、ユーザーの判定がまだ途中。
- 全カードが判定済みのバッチは、取得した時点で取得済み（delivered）になり、次回の「未取得の最新」には出てこない。取得済みにしたくない場合は mark_delivered に false を渡す。

差し戻しの理由コード: ${REASON_LIST}
説明し直しの理由コード: ${CLARIFY_REASON_LIST}`;

const UPDATE_CARD_DESCRIPTION = `投稿済みのカードを、同じバッチの中で書き直す。get_decisions で clarify（説明し直し）として返ってきたカードに使う。

clarify は「内容が良いか悪いかを判断する前に、説明が分かりにくい」という意味。プロダクトのコードは変えず、カードの説明だけを書き直す。
- 専門用語を避け、平易な言葉で書く。背景・前提、何がどう変わるのか（変更前→変更後）を具体的に書く。
- reasons と note に書かれた分かりにくさに、ひとつずつ答える。
  例: background → 背景と前提を足す、diff → 変更前後を並べる、terms → 用語を言い換える、detail → 具体例や数値を足す、visual → add_card_image で画面や図を添付する、split → 論点を1つに絞る（残りは別のバッチで新しいカードにする）。
- 画面を見せたほうが早いときは、add_card_image でスクリーンショットを付けてから（または付け直してから）update_card を呼ぶ。clear_images: true で今の画像をすべて消せる。
- revision_note に、何を分かりやすくしたかを1〜2文で書く。スマホ側に表示される。

update_card を呼ぶと、判定は消えて未判定（pending）に戻り、revision が1つ増え、バッチは open に戻る。ユーザーは同じバッチでもう一度判定する。
- 省略した項目は今の内容のまま残る。body に null を渡すと本文を消す（image のカードのみ）。
- kind を変える場合、body は新しい kind の規則に合っている必要がある（html は HTML、text は Markdown が必須）。
- 承認済み（approved）のカードは書き直せない。`;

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
                "html は自己完結HTML、text は Markdown（どちらも必須）。image では任意で、画像の補足を Markdown で書く",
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
    "add_card_image",
    {
      description: ADD_CARD_IMAGE_DESCRIPTION,
      inputSchema: {
        card_id: addCardImageShape.card_id.describe("submit_cards が返した card_id"),
        slot: addCardImageShape.slot.describe(
          "after（表示する本体、変更後。省略時の既定）、before（変更前）、attachment（補足の添付画像。複数可）",
        ),
        image_base64: z.string().describe("画像ファイルの中身を base64 にした文字列"),
        mime: addCardImageShape.mime.describe("画像の形式"),
        caption: addCardImageShape.caption.describe(
          `画像の説明（${LIMITS.maxCaptionLength}文字まで）。主に attachment で使う`,
        ),
      },
    },
    async (args) => {
      const parsed = addCardImageInputSchema.safeParse(args);
      if (!parsed.success) return invalid(parsed.error);
      try {
        return ok(await addCardImage(db(), images(), parsed.data));
      } catch (error) {
        if (error instanceof NotFoundError || error instanceof InvalidInputError) {
          return fail(error.message);
        }
        throw error;
      }
    },
  );

  server.registerTool(
    "update_card",
    {
      description: UPDATE_CARD_DESCRIPTION,
      inputSchema: {
        card_id: updateCardShape.card_id.describe("書き直すカードの card_id"),
        title: updateCardShape.title.describe("新しい見出し。省略すると今のまま"),
        question: updateCardShape.question.describe(
          "新しい問い。はい／いいえで答えられる1文。省略すると今のまま",
        ),
        kind: updateCardShape.kind.describe("html / image / text。省略すると今のまま"),
        body: updateCardShape.body.describe(
          "新しい本文。省略すると今のまま。null で消す（image のカードのみ）",
        ),
        context: updateCardShape.context.describe("修正の手がかり。省略すると今のまま"),
        revision_note: updateCardShape.revision_note.describe(
          `何を分かりやすくしたかを1〜2文で（${LIMITS.maxRevisionNoteLength}文字まで）`,
        ),
        clear_images: updateCardShape.clear_images.describe(
          "true にすると、今付いている画像（after / before / 添付）をすべて消す",
        ),
      },
    },
    async (args) => {
      const parsed = updateCardInputSchema.safeParse(args);
      if (!parsed.success) return invalid(parsed.error);
      const origin = mcpUser.getStore()?.origin ?? "";
      try {
        return ok(await updateCard(db(), images(), parsed.data, origin));
      } catch (error) {
        if (error instanceof NotFoundError || error instanceof InvalidInputError) {
          return fail(error.message);
        }
        throw error;
      }
    },
  );

  server.registerTool(
    "list_batches",
    {
      description:
        "投稿済みのバッチの一覧を、各状態のカード件数（pending / approved / rejected / skipped / clarify）つきで返す。バッチの状態は open（未判定あり）、completed（全カード判定済み）、delivered（判定を取得済み）。",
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
