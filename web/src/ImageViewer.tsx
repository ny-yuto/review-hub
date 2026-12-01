import { type PointerEvent, useContext, useRef, useState } from "react";
import type { Card, ImageSlot } from "../../shared/src";
import { imageUrl } from "./api";
import { SwipeControl } from "./SwipeCard";
import { clampTransform, IDENTITY, pinchTransform, type Transform, zoomAt } from "./zoom";

/** ダブルタップとみなす間隔（ms）と、指のずれの許容（px） */
const DOUBLE_TAP_MS = 300;
const TAP_SLOP = 10;
/** ダブルタップで拡大する倍率 */
const DOUBLE_TAP_SCALE = 2.5;

interface Gesture {
  /** 始めたときの変換と、指の位置（ビューア左上からの座標） */
  start: Transform;
  points: Map<number, { x: number; y: number }>;
  origin: Map<number, { x: number; y: number }>;
  moved: boolean;
}

/**
 * 画像カード。before があればタブで切り替えられる。
 * ピンチとダブルタップで拡大し、拡大中はドラッグで動かせる。
 * 拡大していないときの1本指の動きは、カードのスワイプ判定にそのまま渡す。
 */
export function ImageViewer({ card }: { card: Card }) {
  const swipe = useContext(SwipeControl);
  const ref = useRef<HTMLDivElement>(null);
  const gesture = useRef<Gesture | null>(null);
  const lastTap = useRef<{ t: number; x: number; y: number } | null>(null);
  const [slot, setSlot] = useState<ImageSlot>("after");
  const [transform, setTransform] = useState<Transform>(IDENTITY);
  const [animate, setAnimate] = useState(false);

  const hasBefore = card.before_image_key !== null;
  const key = slot === "before" ? card.before_image_key : card.image_key;

  if (card.image_key === null) {
    return (
      <div className="card-placeholder">
        <p>このカードの画像はまだ届いていません。</p>
      </div>
    );
  }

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
      moved: false,
    };
    g.points.set(event.pointerId, point);
    // 指が増減するたびに、その時点を基準に取り直す。
    g.start = transform;
    g.origin = new Map(g.points);
    gesture.current = g;
    setAnimate(false);

    if (g.points.size >= 2 || zoomed) {
      // ピンチ中と拡大中は、この領域の動きをカードのスワイプ判定に渡さない。
      swipe.cancel();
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

    if (event.type === "pointercancel" || g.moved || !point) {
      lastTap.current = null;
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

  return (
    <div className="viewer">
      {hasBefore && (
        <div className="viewer-tabs" role="tablist" aria-label="変更前と変更後">
          {(["before", "after"] as const).map((value) => (
            <button
              key={value}
              type="button"
              role="tab"
              aria-selected={slot === value}
              className={slot === value ? "viewer-tab is-selected" : "viewer-tab"}
              onClick={() => setSlot(value)}
            >
              {value === "before" ? "変更前" : "変更後"}
            </button>
          ))}
        </div>
      )}
      <div
        ref={ref}
        className={zoomed ? "viewer-stage is-zoomed" : "viewer-stage"}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerEnd}
        onPointerCancel={onPointerEnd}
      >
        {key && (
          <img
            className={animate ? "viewer-image is-animated" : "viewer-image"}
            src={imageUrl(key)}
            alt={`${card.title}（${slot === "before" ? "変更前" : "変更後"}）`}
            draggable={false}
            style={{
              transform: `translate(${transform.x}px, ${transform.y}px) scale(${transform.scale})`,
            }}
          />
        )}
      </div>
      {zoomed && (
        <button
          type="button"
          className="viewer-reset"
          onClick={() => {
            setAnimate(true);
            setTransform(IDENTITY);
          }}
        >
          等倍に戻す
        </button>
      )}
    </div>
  );
}
