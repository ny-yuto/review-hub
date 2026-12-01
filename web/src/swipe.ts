/**
 * スワイプを判定として扱うかどうかの計算。DOM に依存しないのでテストできる。
 *
 * カード本文の縦スクロールと競合しないよう、次の両方を満たしたときだけ判定にする。
 * - 動きの向きがはっきりしている（横なら横成分が縦成分より十分大きい）
 * - 一定の距離を動かした。または、短い距離でも十分な速さで払った
 */

export type SwipeAction = "approve" | "reject" | "skip";

export const SWIPE = {
  /** ゆっくり動かした場合に判定とする距離（px） */
  distance: 96,
  /** 素早く払った場合に判定とする最小の距離（px） */
  flickDistance: 36,
  /** 「素早く払った」とみなす速さ（px/ms） */
  flickVelocity: 0.55,
  /** 主方向の成分が、もう一方の成分の何倍以上なら向きが決まったとみなすか */
  dominance: 1.4,
  /** 指が動き始めたとみなす距離（px）。これ未満はタップ扱い */
  slop: 8,
} as const;

export interface SwipeInput {
  dx: number;
  dy: number;
  /** 離した瞬間の速度（px/ms）。右と下が正 */
  vx: number;
  vy: number;
  /** 上スワイプ（スキップ）を受け付けるか。本文が縦にスクロールできる場所では false */
  allowUp: boolean;
}

function passes(distance: number, velocity: number): boolean {
  if (distance >= SWIPE.distance) return true;
  return distance >= SWIPE.flickDistance && velocity >= SWIPE.flickVelocity;
}

export function resolveSwipe({ dx, dy, vx, vy, allowUp }: SwipeInput): SwipeAction | null {
  const ax = Math.abs(dx);
  const ay = Math.abs(dy);

  if (ax >= ay * SWIPE.dominance) {
    // 戻す方向に払って離した場合は判定にしない。
    const velocity = Math.sign(dx) === Math.sign(vx) ? Math.abs(vx) : 0;
    if (!passes(ax, velocity)) return null;
    return dx > 0 ? "approve" : "reject";
  }

  if (allowUp && dy < 0 && ay >= ax * SWIPE.dominance) {
    const velocity = vy < 0 ? Math.abs(vy) : 0;
    return passes(ay, velocity) ? "skip" : null;
  }

  return null;
}

/** ドラッグ中に、いまどの判定になりそうかを返す（ラベルの表示用）。 */
export function previewSwipe(dx: number, dy: number, allowUp: boolean): SwipeAction | null {
  const ax = Math.abs(dx);
  const ay = Math.abs(dy);
  if (ax >= ay * SWIPE.dominance && ax > SWIPE.slop) return dx > 0 ? "approve" : "reject";
  if (allowUp && dy < 0 && ay >= ax * SWIPE.dominance && ay > SWIPE.slop) return "skip";
  return null;
}
