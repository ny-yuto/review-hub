import { z } from "zod";
import { CLARIFY_REASON_CODES } from "./clarify-reasons";
import { REJECT_REASON_CODES } from "./reject-reasons";

export * from "./clarify-reasons";
export * from "./reject-reasons";

/**
 * worker と web で共有するスキーマと型。
 * 入力検証と型定義を兼ねるため、ここに zod スキーマを置き、型は z.infer で導出する。
 */

// ---- 上限 -------------------------------------------------------------

export const LIMITS = {
  /** 1バッチのカード数 */
  maxCards: 50,
  /** カード本文のサイズ（UTF-8 のバイト数） */
  maxBodyBytes: 200 * 1024,
  /** context の JSON のサイズ（UTF-8 のバイト数） */
  maxContextBytes: 16 * 1024,
  maxNoteLength: 4000,
  /** 画像1枚のサイズ（デコード後のバイト数） */
  maxImageBytes: 500 * 1024,
  /** 1カードに添付できる画像（slot: attachment）の枚数 */
  maxAttachmentsPerCard: 6,
  /** 添付画像のキャプションの文字数 */
  maxCaptionLength: 200,
  /** update_card で書き直した内容のメモの文字数 */
  maxRevisionNoteLength: 500,
} as const;

const utf8 = new TextEncoder();
export const byteLength = (value: string): number => utf8.encode(value).length;

// ---- 列挙 -------------------------------------------------------------

export const cardKindSchema = z.enum(["html", "image", "text"]);
export type CardKind = z.infer<typeof cardKindSchema>;

export const cardStatusSchema = z.enum(["pending", "approved", "rejected", "skipped", "clarify"]);
export type CardStatus = z.infer<typeof cardStatusSchema>;

export const batchStatusSchema = z.enum(["open", "completed", "delivered"]);
export type BatchStatus = z.infer<typeof batchStatusSchema>;

export const rejectReasonSchema = z.enum(REJECT_REASON_CODES);
export const clarifyReasonSchema = z.enum(CLARIFY_REASON_CODES);

// ---- カードの投稿（MCP: submit_cards） ---------------------------------

const contextSchema = z
  .record(z.string(), z.unknown())
  .refine((value) => byteLength(JSON.stringify(value)) <= LIMITS.maxContextBytes, {
    message: `context は ${LIMITS.maxContextBytes / 1024}KB 以内にしてください`,
  });

/** フィールド単位の形だけを定めたもの。MCP ツールの入力スキーマにも使う。 */
export const cardInputShape = {
  title: z.string().trim().min(1).max(200),
  question: z.string().trim().min(1).max(500),
  kind: cardKindSchema,
  body: z.string().optional(),
  context: contextSchema.optional(),
};

/**
 * kind と body の組み合わせを検証し、問題があればその説明を返す（問題がなければ null）。
 * submit_cards と update_card で同じ規則を使う。
 * - html: 自己完結HTMLの body が必須。
 * - text: Markdown の body が必須。
 * - image: body は任意（画像の説明を Markdown で書ける）。画像は add_card_image で送る。
 */
export function cardBodyIssue(kind: CardKind, body: string | null | undefined): string | null {
  const hasBody = body !== undefined && body !== null && body.trim() !== "";
  if (!hasBody) {
    return kind === "image" ? null : `kind が ${kind} のカードには body が必要です`;
  }
  if (byteLength(body) > LIMITS.maxBodyBytes) {
    return `body は ${LIMITS.maxBodyBytes / 1024}KB 以内にしてください`;
  }
  if (kind === "html" && !/<[a-z!][\s\S]*>/i.test(body)) {
    return "kind が html のカードの body は HTML にしてください";
  }
  return null;
}

export const cardInputSchema = z.object(cardInputShape).superRefine((card, ctx) => {
  const issue = cardBodyIssue(card.kind, card.body);
  if (issue) ctx.addIssue({ code: "custom", path: ["body"], message: issue });
});
export type CardInput = z.infer<typeof cardInputSchema>;

export const submitCardsShape = {
  repo: z.string().trim().min(1).max(200),
  branch: z.string().trim().min(1).max(200).optional(),
  title: z.string().trim().min(1).max(200),
  summary: z.string().trim().max(1000).optional(),
};

export const submitCardsInputSchema = z.object({
  ...submitCardsShape,
  cards: z
    .array(cardInputSchema)
    .min(1, "cards は1件以上必要です")
    .max(LIMITS.maxCards, `cards は ${LIMITS.maxCards} 件までです`),
});
export type SubmitCardsInput = z.infer<typeof submitCardsInputSchema>;

export interface SubmitCardsResult {
  batch_id: string;
  review_url: string;
  card_count: number;
  cards: { card_id: string; seq: number; title: string }[];
}

// ---- 画像（MCP: add_card_image） ------------------------------------------

/** 受け付ける画像の形式と、保存するキーの拡張子。SVG はスクリプトを含められるので受け付けない。 */
export const IMAGE_TYPES = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/webp": "webp",
  "image/gif": "gif",
} as const;
export type ImageMime = keyof typeof IMAGE_TYPES;

/**
 * after: カードの本体として表示する画像（変更後）。before: 変更前。どちらも1枚ずつで、送り直すと置き換わる。
 * attachment: 補足の画像。1カードに複数添付でき、キャプションを付けられる。
 */
export const imageSlotSchema = z.enum(["after", "before", "attachment"]);
export type ImageSlot = z.infer<typeof imageSlotSchema>;

/** base64 にすると約4/3倍になる。空白や改行の分の余裕を少し持たせる。 */
const MAX_IMAGE_BASE64_LENGTH = Math.ceil((LIMITS.maxImageBytes * 4) / 3) + 1024;

export const addCardImageShape = {
  card_id: z.string().trim().min(1),
  slot: imageSlotSchema.optional(),
  image_base64: z
    .string()
    .min(1)
    .max(MAX_IMAGE_BASE64_LENGTH, `画像は ${LIMITS.maxImageBytes / 1024}KB 以内にしてください`),
  mime: z.enum(Object.keys(IMAGE_TYPES) as [ImageMime, ...ImageMime[]]),
  caption: z.string().trim().max(LIMITS.maxCaptionLength).optional(),
};
/** slot を省略した場合は after（カードの本体）として扱う。 */
export const addCardImageInputSchema = z.object({
  ...addCardImageShape,
  slot: imageSlotSchema.default("after"),
});
export type AddCardImageInput = z.infer<typeof addCardImageInputSchema>;

export interface AddCardImageResult {
  card_id: string;
  slot: ImageSlot;
  bytes: number;
  /** この後もう1枚（もう一方の slot）を送れるよう、カードの現在の状態を返す */
  has_after: boolean;
  has_before: boolean;
  /** 添付画像（slot: attachment）の枚数 */
  attachment_count: number;
  /** slot が attachment のとき、追加した添付画像の ID */
  attachment_id?: string;
}

/** 画像のキーの形。`<カードID>-<slot>-<ULID>.<拡張子>` */
export const IMAGE_KEY_PATTERN =
  /^[0-9A-HJKMNP-TV-Z]{26}-(after|before|attachment)-[0-9A-HJKMNP-TV-Z]{26}\.(png|jpg|webp|gif)$/;

// ---- 判定（HTTP: POST /api/cards/:id/decision） -------------------------

/**
 * status が clarify は「内容の可否ではなく、カードの説明が分かりにくいので書き直してほしい」という判定。
 * note は rejected と clarify のときだけ保存し、approved と skipped では消す。
 */
export const decisionInputSchema = z.object({
  status: z.enum(["approved", "rejected", "skipped", "clarify"]),
  reject_reasons: z.array(rejectReasonSchema).max(REJECT_REASON_CODES.length).optional(),
  clarify_reasons: z.array(clarifyReasonSchema).max(CLARIFY_REASON_CODES.length).optional(),
  note: z.string().max(LIMITS.maxNoteLength).optional(),
});
export type DecisionInput = z.infer<typeof decisionInputSchema>;

export const generalNoteInputSchema = z.object({
  general_note: z.string().max(LIMITS.maxNoteLength),
});

// ---- 一覧と詳細 ---------------------------------------------------------

export const listBatchesShape = {
  repo: z.string().trim().min(1).max(200).optional(),
  status: batchStatusSchema.optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
};
export const listBatchesInputSchema = z.object(listBatchesShape);
export type ListBatchesInput = z.infer<typeof listBatchesInputSchema>;

export interface CardCounts {
  pending: number;
  approved: number;
  rejected: number;
  skipped: number;
  clarify: number;
}

export interface BatchSummary {
  id: string;
  repo: string;
  branch: string | null;
  title: string;
  summary: string | null;
  status: BatchStatus;
  general_note: string | null;
  created_at: string;
  completed_at: string | null;
  delivered_at: string | null;
  card_count: number;
  counts: CardCounts;
}

/** カードに添付した画像（slot: attachment）。seq の順に表示する。 */
export interface CardAttachment {
  id: string;
  seq: number;
  image_key: string;
  caption: string | null;
}

export interface Card {
  id: string;
  batch_id: string;
  seq: number;
  title: string;
  question: string;
  kind: CardKind;
  body: string | null;
  image_key: string | null;
  before_image_key: string | null;
  context: Record<string, unknown> | null;
  status: CardStatus;
  reject_reasons: string[] | null;
  clarify_reasons: string[] | null;
  note: string | null;
  decided_at: string | null;
  /** 1から始まり、update_card で書き直すたびに増える */
  revision: number;
  revision_note: string | null;
  revised_at: string | null;
  attachments: CardAttachment[];
}

export interface BatchDetail extends BatchSummary {
  cards: Card[];
}

// ---- エージェントに返す判定JSON（MCP: get_decisions） -------------------

export const getDecisionsShape = {
  batch_id: z.string().trim().min(1).optional(),
  repo: z.string().trim().min(1).max(200).optional(),
  mark_delivered: z.boolean().optional(),
};
export const getDecisionsInputSchema = z
  .object(getDecisionsShape)
  .refine((value) => value.batch_id !== undefined || value.repo !== undefined, {
    message: "batch_id か repo のどちらかを指定してください",
  });
export type GetDecisionsInput = z.infer<typeof getDecisionsInputSchema>;

export interface Decisions {
  batch_id: string;
  repo: string;
  branch: string | null;
  title: string;
  status: BatchStatus;
  summary: CardCounts;
  rejected: {
    card_id: string;
    title: string;
    question: string;
    reasons: string[];
    note: string | null;
    context: Record<string, unknown> | null;
  }[];
  /** 説明し直しを求められたカード。update_card で書き直すための材料をすべて含める。 */
  clarify: {
    card_id: string;
    title: string;
    question: string;
    kind: CardKind;
    body: string | null;
    has_images: boolean;
    revision: number;
    reasons: string[];
    note: string | null;
    context: Record<string, unknown> | null;
  }[];
  skipped: { card_id: string; title: string }[];
  approved: { card_id: string; title: string }[];
  pending: { card_id: string; title: string }[];
  general_note: string | null;
}

// ---- カードの書き直し（MCP: update_card） -----------------------------------

export const updateCardShape = {
  card_id: z.string().trim().min(1),
  title: cardInputShape.title.optional(),
  question: cardInputShape.question.optional(),
  kind: cardKindSchema.optional(),
  /** 省略すると今の本文を残す。null は本文を消す（image のカードのみ意味がある）。 */
  body: z.string().nullable().optional(),
  context: contextSchema.optional(),
  revision_note: z.string().trim().max(LIMITS.maxRevisionNoteLength).optional(),
  clear_images: z.boolean().optional(),
};
export const updateCardInputSchema = z.object(updateCardShape);
export type UpdateCardInput = z.infer<typeof updateCardInputSchema>;

export interface UpdateCardResult {
  card_id: string;
  batch_id: string;
  review_url: string;
  revision: number;
  status: "pending";
  has_after: boolean;
  has_before: boolean;
  attachment_count: number;
}

// ---- HTMLカードのフレーム -------------------------------------------------

/**
 * HTMLカードのフレームが、本文の高さを親ページに伝えるメッセージの種類。
 * 親はこの高さに iframe を合わせ、本文のスクロールを親側で扱う。
 */
export const FRAME_HEIGHT_MESSAGE = "review-hub:frame-height";

/** フレームが申告できる高さの上限（px）。本文は信頼できない入力なので上限を設ける。 */
export const FRAME_MAX_HEIGHT = 20000;

// ---- その他 -------------------------------------------------------------

/** GET /api/me の応答 */
export const meResponseSchema = z.object({
  email: z.string(),
});
export type MeResponse = z.infer<typeof meResponseSchema>;

/** API のエラー応答 */
export const errorResponseSchema = z.object({
  error: z.string(),
  issues: z.array(z.object({ path: z.string(), message: z.string() })).optional(),
});
export type ErrorResponse = z.infer<typeof errorResponseSchema>;
