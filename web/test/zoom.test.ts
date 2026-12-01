import { describe, expect, it } from "vitest";
import { clampTransform, IDENTITY, MAX_SCALE, pinchTransform, zoomAt } from "../src/zoom";

const W = 300;
const H = 400;

describe("clampTransform", () => {
  it("倍率を 1 から上限の間に収める", () => {
    expect(clampTransform({ scale: 0.5, x: 0, y: 0 }, W, H)).toEqual(IDENTITY);
    expect(clampTransform({ scale: 99, x: 0, y: 0 }, W, H).scale).toBe(MAX_SCALE);
  });

  it("画像が表示領域から離れないよう位置を収める", () => {
    expect(clampTransform({ scale: 2, x: 50, y: 50 }, W, H)).toEqual({ scale: 2, x: 0, y: 0 });
    expect(clampTransform({ scale: 2, x: -999, y: -999 }, W, H)).toEqual({
      scale: 2,
      x: -W,
      y: -H,
    });
  });
});

describe("zoomAt", () => {
  it("指定した点が動かないように拡大する", () => {
    const at = { x: 150, y: 200 };
    const t = zoomAt(at, 2, W, H);
    // 画面上の点 at の下にある画像上の点は、拡大の前後で同じ。
    expect((at.x - t.x) / t.scale).toBeCloseTo(at.x);
    expect((at.y - t.y) / t.scale).toBeCloseTo(at.y);
  });
});

describe("pinchTransform", () => {
  it("指の間隔が2倍になれば2倍に拡大する", () => {
    const t = pinchTransform(
      IDENTITY,
      [
        { x: 100, y: 200 },
        { x: 200, y: 200 },
      ],
      [
        { x: 50, y: 200 },
        { x: 250, y: 200 },
      ],
      W,
      H,
    );
    expect(t.scale).toBeCloseTo(2);
    // 中点 (150, 200) の下にあった点は、そのまま中点の下にある。
    expect((150 - t.x) / t.scale).toBeCloseTo(150);
    expect((200 - t.y) / t.scale).toBeCloseTo(200);
  });

  it("等倍より小さくはならない", () => {
    const t = pinchTransform(
      IDENTITY,
      [
        { x: 50, y: 200 },
        { x: 250, y: 200 },
      ],
      [
        { x: 140, y: 200 },
        { x: 160, y: 200 },
      ],
      W,
      H,
    );
    expect(t).toEqual(IDENTITY);
  });

  it("指が同じ位置から始まった場合は何もしない", () => {
    const start = { scale: 2, x: -10, y: -10 };
    const same = { x: 10, y: 10 };
    expect(pinchTransform(start, [same, same], [same, { x: 90, y: 90 }], W, H)).toBe(start);
  });
});
