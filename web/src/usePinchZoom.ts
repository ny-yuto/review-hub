import { type CSSProperties, type PointerEvent, useRef, useState } from "react";
import { clampTransform, IDENTITY, pinchTransform, type Transform, zoomAt } from "./zoom";

/** ダブルタップとみなす間隔（ms）と、指のずれの許容（px） */
const DOUBLE_TAP_MS = 300;
const TAP_SLOP = 10;
/** ダブルタップで拡大する倍率 */
const DOUBLE_TAP_SCALE = 2.5;

interface Gesture {
  /** 始めたときの変換と、指の位置（表示領域の左上からの座標） */
  start: Transform;
  points: Map<number, { x: number; y: number }>;
  origin: Map<number, { x: number; y: number }>;
  /** 最初の指を置いた位置。1本指で払った距離を出すのに使う */
  first: { x: number; y: number };
  /** このジェスチャーで同時に触れた指の最大数 */
  maxPoints: number;
  moved: boolean;
}

interface Options {
  /**
   * ピンチ中と拡大中に、この領域が指の動きを引き受けたときに呼ぶ。
   * カードのスワイプ判定を止めるのに使う。
   */
  onTakeOver?: () => void;
  /** 拡大していないときに、1本指で動かして離したときに呼ぶ（払った距離） */
  onSwipe?: (dx: number, dy: number) => void;
}

/**
 * 画像のピンチ、ダブルタップでの拡大と、拡大中のドラッグでの移動。
 * 返した handlers を表示領域の要素に、imageStyle を画像に付ける。
 * 画像は表示領域いっぱい（object-fit: contain、transform-origin: 0 0）に置く前提。
 */
export function usePinchZoom({ onTakeOver, onSwipe }: Options = {}) {
  const ref = useRef<HTMLDivElement>(null);
  const gesture = useRef<Gesture | null>(null);
  const lastTap = useRef<{ t: number; x: number; y: number } | null>(null);
  const [transform, setTransform] = useState<Transform>(IDENTITY);
  const [animate, setAnimate] = useState(false);

  const size = () => {
    const rect = ref.current?.getBoundingClientRect();
    return {
      width: rect?.width ?? 0,
      height: rect?.height ?? 0,
      left: rect?.left ?? 0,
      top: rect?.top ?? 0,
    };
  };

  const local = (event: PointerEvent) => {
    const { left, top } = size();
    return { x: event.clientX - left, y: event.clientY - top };
  };

  const zoomed = transform.scale > 1;

  const reset = () => {
    setAnimate(true);
    setTransform(IDENTITY);
  };

  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (event.pointerType === "mouse" && event.button !== 0) return;
    const point = local(event);
    // 最初の指が置かれた時点では、ほかに触れている指はない。前のジェスチャーの終わりを
    // 受け取れなかった場合（カードのスワイプに引き継がれた場合など）に備えて、ここで捨てる。
    if (event.isPrimary) gesture.current = null;
    const g = gesture.current ?? {
      start: transform,
      points: new Map(),
      origin: new Map(),
      first: point,
      maxPoints: 0,
      moved: false,
    };
    g.points.set(event.pointerId, point);
    g.maxPoints = Math.max(g.maxPoints, g.points.size);
    // 指が増減するたびに、その時点を基準に取り直す。
    g.start = transform;
    g.origin = new Map(g.points);
    gesture.current = g;
    setAnimate(false);

    if (g.points.size >= 2 || zoomed) {
      // ピンチ中と拡大中は、この領域の動きを外（カードのスワイプ判定など）に渡さない。
      onTakeOver?.();
      event.stopPropagation();
      ref.current?.setPointerCapture(event.pointerId);
    }
  };

  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const g = gesture.current;
    if (!g?.points.has(event.pointerId)) return;
    const point = local(event);
    const origin = g.origin.get(event.pointerId);
    if (origin && Math.hypot(point.x - origin.x, point.y - origin.y) > TAP_SLOP) g.moved = true;
    g.points.set(event.pointerId, point);

    const { width, height } = size();
    if (g.points.size >= 2) {
      event.stopPropagation();
      const [a, b] = [...g.points.keys()];
      if (a === undefined || b === undefined) return;
      const from = [g.origin.get(a), g.origin.get(b)];
      const to = [g.points.get(a), g.points.get(b)];
      if (!from[0] || !from[1] || !to[0] || !to[1]) return;
      setTransform(pinchTransform(g.start, [from[0], from[1]], [to[0], to[1]], width, height));
    } else if (g.start.scale > 1 && origin) {
      event.stopPropagation();
      setTransform(
        clampTransform(
          {
            scale: g.start.scale,
            x: g.start.x + point.x - origin.x,
            y: g.start.y + point.y - origin.y,
          },
          width,
          height,
        ),
      );
    }
  };

  const onPointerEnd = (event: PointerEvent<HTMLDivElement>) => {
    const g = gesture.current;
    if (!g?.points.has(event.pointerId)) return;
    const point = g.points.get(event.pointerId);
    g.points.delete(event.pointerId);
    if (zoomed) event.stopPropagation();

    if (g.points.size > 0) {
      g.start = transform;
      g.origin = new Map(g.points);
      return;
    }
    gesture.current = null;

    // 1倍より小さくはしない。ほぼ1倍なら元の位置に戻す。
    if (transform.scale <= 1.02 && transform !== IDENTITY) {
      setAnimate(true);
      setTransform(IDENTITY);
    }

    if (event.type === "pointercancel" || !point) {
      lastTap.current = null;
      return;
    }
    if (g.moved) {
      lastTap.current = null;
      if (g.maxPoints === 1 && g.start.scale <= 1)
        onSwipe?.(point.x - g.first.x, point.y - g.first.y);
      return;
    }
    const previous = lastTap.current;
    if (
      previous &&
      event.timeStamp - previous.t <= DOUBLE_TAP_MS &&
      Math.hypot(point.x - previous.x, point.y - previous.y) <= TAP_SLOP * 3
    ) {
      lastTap.current = null;
      const { width, height } = size();
      setAnimate(true);
      setTransform(zoomed ? IDENTITY : zoomAt(point, DOUBLE_TAP_SCALE, width, height));
    } else {
      lastTap.current = { t: event.timeStamp, x: point.x, y: point.y };
    }
  };

  const imageStyle: CSSProperties = {
    transform: `translate(${transform.x}px, ${transform.y}px) scale(${transform.scale})`,
  };

  return {
    ref,
    zoomed,
    animate,
    reset,
    imageStyle,
    handlers: {
      onPointerDown,
      onPointerMove,
      onPointerUp: onPointerEnd,
      onPointerCancel: onPointerEnd,
    },
  };
}
