/**
 * 「説明し直し（clarify）」の理由の一覧。増減するときはこのファイルだけを変える。
 * 内容の可否ではなく、カードの説明が分かりにくいときに選ぶ。
 * code は判定JSONでエージェントに返る値、label はスマホUIのチップに出す文言。
 */
export const CLARIFY_REASONS = [
  { code: "background", label: "背景・前提が分からない" },
  { code: "diff", label: "変更前後が分からない" },
  { code: "terms", label: "専門用語が難しい" },
  { code: "detail", label: "詳細が足りない" },
  { code: "visual", label: "画面・図で見たい" },
  { code: "split", label: "論点が多すぎる" },
] as const;

export type ClarifyReasonCode = (typeof CLARIFY_REASONS)[number]["code"];

export const CLARIFY_REASON_CODES = CLARIFY_REASONS.map((r) => r.code) as [
  ClarifyReasonCode,
  ...ClarifyReasonCode[],
];
