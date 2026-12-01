import { describe, expect, it } from "vitest";
import { previewSwipe, resolveSwipe, SWIPE } from "../src/swipe";

const still = { vx: 0, vy: 0 };

describe("resolveSwipe", () => {
  it("十分な距離の横スワイプを判定にする", () => {
    expect(resolveSwipe({ dx: SWIPE.distance, dy: 10, ...still, allowUp: false })).toBe("approve");
    expect(resolveSwipe({ dx: -SWIPE.distance, dy: -10, ...still, allowUp: false })).toBe("reject");
  });

  it("距離が足りないゆっくりした動きは判定にしない", () => {
    expect(resolveSwipe({ dx: SWIPE.distance - 1, dy: 0, ...still, allowUp: true })).toBeNull();
    expect(resolveSwipe({ dx: 0, dy: -(SWIPE.distance - 1), ...still, allowUp: true })).toBeNull();
  });

  it("短い距離でも素早く払えば判定にする", () => {
    expect(resolveSwipe({ dx: 40, dy: 5, vx: 0.8, vy: 0, allowUp: false })).toBe("approve");
    expect(resolveSwipe({ dx: -40, dy: 5, vx: -0.8, vy: 0, allowUp: false })).toBe("reject");
  });

  it("払った向きが動かした向きと逆なら判定にしない", () => {
    expect(resolveSwipe({ dx: 40, dy: 0, vx: -0.8, vy: 0, allowUp: false })).toBeNull();
  });

  it("ごく短い距離は、速くても判定にしない", () => {
    expect(
      resolveSwipe({ dx: SWIPE.flickDistance - 1, dy: 0, vx: 3, vy: 0, allowUp: false }),
    ).toBeNull();
  });

  it("斜めの動きは判定にしない", () => {
    expect(resolveSwipe({ dx: 120, dy: 110, ...still, allowUp: true })).toBeNull();
    expect(resolveSwipe({ dx: 120, dy: -110, ...still, allowUp: true })).toBeNull();
  });

  it("上スワイプは、許可されているときだけスキップにする", () => {
    expect(resolveSwipe({ dx: 5, dy: -120, ...still, allowUp: true })).toBe("skip");
    expect(resolveSwipe({ dx: 5, dy: -120, ...still, allowUp: false })).toBeNull();
  });

  it("下スワイプは判定にしない", () => {
    expect(resolveSwipe({ dx: 0, dy: 200, vx: 0, vy: 2, allowUp: true })).toBeNull();
  });
});

describe("previewSwipe", () => {
  it("動かしている向きの判定を返す", () => {
    expect(previewSwipe(30, 2, false)).toBe("approve");
    expect(previewSwipe(-30, 2, false)).toBe("reject");
    expect(previewSwipe(2, -30, true)).toBe("skip");
    expect(previewSwipe(2, -30, false)).toBeNull();
    expect(previewSwipe(3, 3, true)).toBeNull();
  });
});
