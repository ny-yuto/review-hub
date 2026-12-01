/**
 * 差し戻し理由の一覧。増減するときはこのファイルだけを変える。
 * code は判定JSONでエージェントに返る値、label はスマホUIのチップに出す文言。
 */
export const REJECT_REASONS = [
  { code: "layout", label: "余白・配置" },
  { code: "copy", label: "文言" },
  { code: "color", label: "色・コントラスト" },
  { code: "behavior", label: "挙動が違う" },
  { code: "spec", label: "仕様の誤解" },
  { code: "scope", label: "頼んでいない変更" },
  { code: "other", label: "その他" },
] as const;

export type RejectReasonCode = (typeof REJECT_REASONS)[number]["code"];

export const REJECT_REASON_CODES = REJECT_REASONS.map((r) => r.code) as [
  RejectReasonCode,
  ...RejectReasonCode[],
];
