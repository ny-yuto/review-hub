/**
 * 画像の拡大と移動の計算。DOM に依存しないのでテストできる。
 *
 * 変換は「左上を原点に scale 倍してから (x, y) だけ動かす」。
 * 画面上の点 p と、画像（等倍）上の点 q の関係は p = (x, y) + scale * q。
 */

export interface Transform {
  scale: number;
  x: number;
  y: number;
}

export interface Point {
  x: number;
  y: number;
}

export const IDENTITY: Transform = { scale: 1, x: 0, y: 0 };

export const MAX_SCALE = 5;

const clamp = (value: number, min: number, max: number) => Math.min(Math.max(value, min), max);

/** 倍率を範囲に収め、画像が表示領域の外に離れていかないよう位置を収める。 */
export function clampTransform(t: Transform, width: number, height: number): Transform {
  const scale = clamp(t.scale, 1, MAX_SCALE);
  return {
    scale,
    x: clamp(t.x, width - width * scale, 0),
    y: clamp(t.y, height - height * scale, 0),
  };
}

/** 画面上の点 at を中心に、指定の倍率へ拡大する。 */
export function zoomAt(at: Point, scale: number, width: number, height: number): Transform {
  return clampTransform({ scale, x: at.x - at.x * scale, y: at.y - at.y * scale }, width, height);
}

const middle = (a: Point, b: Point): Point => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
const distance = (a: Point, b: Point): number => Math.hypot(a.x - b.x, a.y - b.y);

/**
 * ピンチ。2本の指が from から to に動いたときの変換を返す。
 * 始めたときに2本の指の中点の下にあった画像上の点が、いまの中点の下に来るようにする。
 */
export function pinchTransform(
  start: Transform,
  from: [Point, Point],
  to: [Point, Point],
  width: number,
  height: number,
): Transform {
  const startDistance = distance(from[0], from[1]);
  if (startDistance === 0) return start;
  const scale = clamp((start.scale * distance(to[0], to[1])) / startDistance, 1, MAX_SCALE);
  const m0 = middle(from[0], from[1]);
  const m1 = middle(to[0], to[1]);
  const qx = (m0.x - start.x) / start.scale;
  const qy = (m0.y - start.y) / start.scale;
  return clampTransform({ scale, x: m1.x - qx * scale, y: m1.y - qy * scale }, width, height);
}
