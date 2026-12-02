/**
 * カードに付いた画像の並びと、拡大表示での移動の計算。DOM に依存しないのでテストできる。
 */
import type { Card, ImageSlot } from "../../shared/src";

export interface GalleryImage {
  /** 並びの中で一意な値（React の key と、拡大表示の切り替えに使う） */
  id: string;
  slot: ImageSlot;
  key: string;
  /** 変更前・変更後の区別。添付画像は null */
  label: string | null;
  caption: string | null;
  alt: string;
}

export const SLOT_LABELS: Record<"before" | "after", string> = {
  before: "変更前",
  after: "変更後",
};

const hasText = (value: string | null): boolean => value !== null && value.trim() !== "";

/** 変更前・変更後・添付画像のどれか1枚でも付いているか */
export function hasCardImages(card: Card): boolean {
  return card.image_key !== null || card.before_image_key !== null || card.attachments.length > 0;
}

/**
 * 画像だけのカードか。本文も添付画像もない image カードは、表示領域いっぱいの
 * ビューアで見せる（その場でピンチ・ダブルタップで拡大できる）。
 */
export function isPureImageCard(card: Card): boolean {
  return card.kind === "image" && !hasText(card.body) && card.attachments.length === 0;
}

/** カードの画像を、変更前 → 変更後 → 添付画像（seq 順）の順に並べる。 */
export function cardImages(card: Card): GalleryImage[] {
  const images: GalleryImage[] = [];
  const pair = card.before_image_key !== null && card.image_key !== null;
  if (card.before_image_key !== null) {
    images.push({
      id: "before",
      slot: "before",
      key: card.before_image_key,
      label: SLOT_LABELS.before,
      caption: null,
      alt: `${card.title}（${SLOT_LABELS.before}）`,
    });
  }
  if (card.image_key !== null) {
    images.push({
      id: "after",
      slot: "after",
      key: card.image_key,
      // 変更前がなければ「変更後」とは呼ばない（ただのカードの画像）。
      label: pair ? SLOT_LABELS.after : null,
      caption: null,
      alt: pair ? `${card.title}（${SLOT_LABELS.after}）` : card.title,
    });
  }
  const attachments = [...card.attachments].sort((a, b) => a.seq - b.seq);
  attachments.forEach((attachment, index) => {
    const caption = hasText(attachment.caption) ? attachment.caption : null;
    images.push({
      id: `attachment-${attachment.id}`,
      slot: "attachment",
      key: attachment.image_key,
      label: null,
      caption,
      alt: caption ?? `${card.title}（添付画像 ${index + 1}）`,
    });
  });
  return images;
}

/** 前後の画像へ移る。端では止まる（ループしない）。 */
export function stepIndex(index: number, step: number, count: number): number {
  if (count <= 0) return 0;
  return Math.min(Math.max(index + step, 0), count - 1);
}

/** 拡大表示で、横に払ったときに前後どちらへ移るか。-1 は前、1 は次、0 は移らない。 */
export const LIGHTBOX_SWIPE = {
  /** 判定とする横の距離（px） */
  distance: 60,
  /** 横の成分が縦の成分の何倍以上なら横に払ったとみなすか */
  dominance: 1.4,
} as const;

export function swipeStep(dx: number, dy: number): -1 | 0 | 1 {
  const ax = Math.abs(dx);
  if (ax < LIGHTBOX_SWIPE.distance || ax < Math.abs(dy) * LIGHTBOX_SWIPE.dominance) return 0;
  // 左に払うと次の画像、右に払うと前の画像。
  return dx < 0 ? 1 : -1;
}
