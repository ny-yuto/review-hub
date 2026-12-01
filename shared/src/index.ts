import { z } from "zod";
import { REJECT_REASON_CODES } from "./reject-reasons";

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
} as const;

const utf8 = new TextEncoder();
export const byteLength = (value: string): number => utf8.encode(value).length;

// ---- 列挙 -------------------------------------------------------------

export const cardKindSchema = z.enum(["html", "image", "text"]);
export type CardKind = z.infer<typeof cardKindSchema>;

export const cardStatusSchema = z.enum(["pending", "approved", "rejected", "skipped"]);
export type CardStatus = z.infer<typeof cardStatusSchema>;

export const batchStatusSchema = z.enum(["open", "completed", "delivered"]);
export type BatchStatus = z.infer<typeof batchStatusSchema>;

export const rejectReasonSchema = z.enum(REJECT_REASON_CODES);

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

export const cardInputSchema = z.object(cardInputShape).superRefine((card, ctx) => {
  const hasBody = card.body !== undefined && card.body.trim() !== "";
  if (card.kind === "image") {
    if (hasBody) {
      ctx.addIssue({
        code: "custom",
        path: ["body"],
        message: "kind が image のカードに body は付けられません。画像は add_card_image で送ります",
      });
    }
    return;
  }
  if (!hasBody) {
    ctx.addIssue({
      code: "custom",
      path: ["body"],
      message: `kind が ${card.kind} のカードには body が必要です`,
    });
    return;
  }
  const body = card.body ?? "";
  if (byteLength(body) > LIMITS.maxBodyBytes) {
    ctx.addIssue({
      code: "custom",
      path: ["body"],
      message: `body は ${LIMITS.maxBodyBytes / 1024}KB 以内にしてください`,
    });
  }
  if (card.kind === "html" && !/<[a-z!][\s\S]*>/i.test(body)) {
    ctx.addIssue({
      code: "custom",
      path: ["body"],
      message: "kind が html のカードの body は HTML にしてください",
    });
  }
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

export const imageSlotSchema = z.enum(["after", "before"]);
export type ImageSlot = z.infer<typeof imageSlotSchema>;

/** base64 にすると約4/3倍になる。空白や改行の分の余裕を少し持たせる。 */
const MAX_IMAGE_BASE64_LENGTH = Math.ceil((LIMITS.maxImageBytes * 4) / 3) + 1024;

export const addCardImageShape = {
  card_id: z.string().trim().min(1),
  slot: imageSlotSchema,
  image_base64: z
    .string()
    .min(1)
    .max(MAX_IMAGE_BASE64_LENGTH, `画像は ${LIMITS.maxImageBytes / 1024}KB 以内にしてください`),
  mime: z.enum(Object.keys(IMAGE_TYPES) as [ImageMime, ...ImageMime[]]),
};
export const addCardImageInputSchema = z.object(addCardImageShape);
export type AddCardImageInput = z.infer<typeof addCardImageInputSchema>;

export interface AddCardImageResult {
  card_id: string;
  slot: ImageSlot;
  bytes: number;
  /** この後もう1枚（もう一方の slot）を送れるよう、カードの現在の状態を返す */
  has_after: boolean;
  has_before: boolean;
}

/** 画像のキーの形。`<カードID>-<slot>-<ULID>.<拡張子>` */
export const IMAGE_KEY_PATTERN =
  /^[0-9A-HJKMNP-TV-Z]{26}-(after|before)-[0-9A-HJKMNP-TV-Z]{26}\.(png|jpg|webp|gif)$/;

// ---- 判定（HTTP: POST /api/cards/:id/decision） -------------------------

export const decisionInputSchema = z.object({
  status: z.enum(["approved", "rejected", "skipped"]),
  reject_reasons: z.array(rejectReasonSchema).max(REJECT_REASON_CODES.length).optional(),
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
  note: string | null;
  decided_at: string | null;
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
  skipped: { card_id: string; title: string }[];
  approved: { card_id: string; title: string }[];
  pending: { card_id: string; title: string }[];
  general_note: string | null;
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
