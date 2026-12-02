import { describe, expect, it } from "vitest";
import type { Card } from "../../shared/src";
import {
  cardImages,
  hasCardImages,
  isPureImageCard,
  LIGHTBOX_SWIPE,
  stepIndex,
  swipeStep,
} from "../src/gallery";

const card = (overrides: Partial<Card> = {}): Card => ({
  id: "CARD",
  batch_id: "BATCH",
  seq: 1,
  title: "一覧の行の高さ",
  question: "この詰め具合でよいか",
  kind: "image",
  body: null,
  image_key: null,
  before_image_key: null,
  context: null,
  status: "pending",
  reject_reasons: null,
  clarify_reasons: null,
  note: null,
  decided_at: null,
  revision: 1,
  revision_note: null,
  revised_at: null,
  attachments: [],
  ...overrides,
});

const attachment = (seq: number, caption: string | null = null) => ({
  id: `A${seq}`,
  seq,
  image_key: `key-attachment-${seq}.png`,
  caption,
});

describe("isPureImageCard", () => {
  it("本文も添付画像もない image カードだけを画像だけのカードとみなす", () => {
    expect(isPureImageCard(card())).toBe(true);
    expect(isPureImageCard(card({ image_key: "a.png", before_image_key: "b.png" }))).toBe(true);
    expect(isPureImageCard(card({ body: "  \n " }))).toBe(true);
    expect(isPureImageCard(card({ body: "見どころ" }))).toBe(false);
    expect(isPureImageCard(card({ attachments: [attachment(1)] }))).toBe(false);
    expect(isPureImageCard(card({ kind: "text", body: "本文" }))).toBe(false);
  });
});

describe("hasCardImages", () => {
  it("変更前・変更後・添付画像のどれかがあれば true", () => {
    expect(hasCardImages(card())).toBe(false);
    expect(hasCardImages(card({ image_key: "a.png" }))).toBe(true);
    expect(hasCardImages(card({ before_image_key: "b.png" }))).toBe(true);
    expect(hasCardImages(card({ attachments: [attachment(1)] }))).toBe(true);
  });
});

describe("cardImages", () => {
  it("変更前 → 変更後 → 添付画像（seq 順）の順に並べる", () => {
    const images = cardImages(
      card({
        image_key: "after.png",
        before_image_key: "before.png",
        attachments: [attachment(2, "設定画面"), attachment(1)],
      }),
    );
    expect(images.map((image) => image.key)).toEqual([
      "before.png",
      "after.png",
      "key-attachment-1.png",
      "key-attachment-2.png",
    ]);
    expect(images.map((image) => image.label)).toEqual(["変更前", "変更後", null, null]);
    expect(images[3]?.caption).toBe("設定画面");
    expect(images[3]?.alt).toBe("設定画面");
    expect(images[2]?.alt).toBe("一覧の行の高さ（添付画像 1）");
    expect(new Set(images.map((image) => image.id)).size).toBe(images.length);
  });

  it("変更前がなければ、本体の画像を「変更後」と呼ばない", () => {
    const [image] = cardImages(card({ image_key: "after.png" }));
    expect(image?.label).toBeNull();
    expect(image?.alt).toBe("一覧の行の高さ");
  });

  it("変更前だけが届いている場合も並べる", () => {
    const images = cardImages(card({ before_image_key: "before.png" }));
    expect(images.map((image) => image.slot)).toEqual(["before"]);
  });

  it("空白だけのキャプションは無いものとして扱う", () => {
    const [image] = cardImages(card({ attachments: [attachment(1, "  ")] }));
    expect(image?.caption).toBeNull();
  });
});

describe("stepIndex", () => {
  it("端で止まる", () => {
    expect(stepIndex(0, -1, 3)).toBe(0);
    expect(stepIndex(0, 1, 3)).toBe(1);
    expect(stepIndex(2, 1, 3)).toBe(2);
    expect(stepIndex(5, 0, 3)).toBe(2);
    expect(stepIndex(0, 1, 0)).toBe(0);
  });
});

describe("swipeStep", () => {
  const d = LIGHTBOX_SWIPE.distance;

  it("左に払うと次、右に払うと前", () => {
    expect(swipeStep(-d, 0)).toBe(1);
    expect(swipeStep(d, 0)).toBe(-1);
  });

  it("短い動きと、縦の動きは移らない", () => {
    expect(swipeStep(-(d - 1), 0)).toBe(0);
    expect(swipeStep(-d, d)).toBe(0);
    expect(swipeStep(0, -200)).toBe(0);
  });
});
