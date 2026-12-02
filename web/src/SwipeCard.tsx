import {
  createContext,
  type PointerEvent,
  type ReactNode,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { Card } from "../../shared/src";
import { previewSwipe, resolveSwipe, SWIPE, type SwipeAction } from "./swipe";

/**
 * カードが画面外へ出ていくときの判定。スワイプの3方向に加えて、説明し直し（下へ出ていく）。
 * 説明し直しはボタンとキーボードからだけ選べる。下スワイプは本文のスクロールと競合するので使わない。
 */
export type ExitAction = SwipeAction | "clarify";

interface Props {
  card: Card;
  /** 画面外へ出ていくアニメーション中の判定 */
  exiting: ExitAction | null;
  disabled: boolean;
  onAction: (action: SwipeAction) => void;
  children: ReactNode;
}

interface Drag {
  pointerId: number;
  startX: number;
  startY: number;
  /** 上スワイプを受け付けるか（見出しから始めた、または本文がスクロールしない） */
  allowUp: boolean;
  active: boolean;
  samples: { x: number; y: number; t: number }[];
}

/**
 * カードの中身から、進行中のスワイプをやめさせるための口。
 * 画像のピンチのように、中身が自分でジェスチャーを扱い始めたときに呼ぶ。
 */
export const SwipeControl = createContext<{ cancel: () => void }>({ cancel: () => {} });

const LABELS: Record<ExitAction, string> = {
  approve: "承認",
  reject: "差し戻し",
  skip: "スキップ",
  clarify: "説明し直し",
};

const EXIT_TRANSFORM: Record<ExitAction, string> = {
  approve: "translate(130%, 0) rotate(14deg)",
  reject: "translate(-130%, 0) rotate(-14deg)",
  skip: "translate(0, -120%)",
  clarify: "translate(0, 110%)",
};

/**
 * スワイプで判定できるカード。
 *
 * 縦スクロールとの両立:
 * - 本文には touch-action: pan-y を付け、縦の動きはブラウザのスクロールに任せる。
 *   横の動きだけがポインターイベントとして届くので、それを判定に使う。
 * - 上スワイプ（スキップ）は、見出し部分から始めたときと、本文がスクロールしないときだけ受け付ける。
 */
export function SwipeCard({ card, exiting, disabled, onAction, children }: Props) {
  const rootRef = useRef<HTMLDivElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const drag = useRef<Drag | null>(null);
  const [offset, setOffset] = useState<{ x: number; y: number; dragging: boolean }>({
    x: 0,
    y: 0,
    dragging: false,
  });
  const [scrollable, setScrollable] = useState(false);

  // 本文の表示領域の高さを CSS 変数で渡し、スクロールできるかどうかを追う。
  useEffect(() => {
    const body = bodyRef.current;
    const content = contentRef.current;
    if (!body || !content) return;
    const measure = () => {
      body.style.setProperty("--body-height", `${body.clientHeight}px`);
      setScrollable(content.scrollHeight > body.clientHeight + 1);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(body);
    observer.observe(content);
    return () => observer.disconnect();
  }, []);

  const reset = () => {
    drag.current = null;
    setOffset({ x: 0, y: 0, dragging: false });
  };

  const control = useMemo(
    () => ({
      cancel: () => {
        const d = drag.current;
        if (!d) return;
        if (d.active && rootRef.current?.hasPointerCapture(d.pointerId)) {
          rootRef.current.releasePointerCapture(d.pointerId);
        }
        drag.current = null;
        setOffset({ x: 0, y: 0, dragging: false });
      },
    }),
    [],
  );

  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (disabled || exiting || !event.isPrimary || event.button !== 0) return;
    const target = event.target as Element;
    if (target.closest("button, a, input, textarea, select")) return;
    const fromHeader = target.closest("[data-swipe-any]") !== null;
    drag.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      allowUp: fromHeader || !scrollable,
      active: false,
      samples: [{ x: event.clientX, y: event.clientY, t: event.timeStamp }],
    };
  };

  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d || event.pointerId !== d.pointerId) return;
    const dx = event.clientX - d.startX;
    const dy = event.clientY - d.startY;

    if (!d.active) {
      if (Math.hypot(dx, dy) < SWIPE.slop) return;
      const horizontal = Math.abs(dx) >= Math.abs(dy);
      const upward = d.allowUp && dy < 0;
      if (!horizontal && !upward) {
        // 縦の動き。スクロールに任せ、このジェスチャーは追わない。
        drag.current = null;
        return;
      }
      d.active = true;
      rootRef.current?.setPointerCapture(d.pointerId);
    }

    d.samples.push({ x: event.clientX, y: event.clientY, t: event.timeStamp });
    if (d.samples.length > 8) d.samples.shift();
    setOffset({ x: dx, y: d.allowUp ? Math.min(dy, 0) : 0, dragging: true });
  };

  const onPointerUp = (event: PointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d || event.pointerId !== d.pointerId) return;
    if (!d.active) {
      drag.current = null;
      return;
    }
    const dx = event.clientX - d.startX;
    const dy = event.clientY - d.startY;
    // 離す直前の約100msの動きから速度を出す。
    const recent = d.samples.filter((s) => event.timeStamp - s.t <= 100);
    const first = recent[0] ?? d.samples[d.samples.length - 1];
    const dt = first ? Math.max(event.timeStamp - first.t, 1) : 1;
    const vx = first ? (event.clientX - first.x) / dt : 0;
    const vy = first ? (event.clientY - first.y) / dt : 0;
    const action = resolveSwipe({ dx, dy, vx, vy, allowUp: d.allowUp });
    reset();
    if (action) onAction(action);
  };

  const preview: ExitAction | null =
    exiting ??
    (offset.dragging ? previewSwipe(offset.x, offset.y, drag.current?.allowUp ?? false) : null);
  const progress = exiting
    ? 1
    : Math.min(Math.max(Math.abs(offset.x), Math.abs(offset.y)) / SWIPE.distance, 1);

  const transform = exiting
    ? EXIT_TRANSFORM[exiting]
    : `translate(${offset.x}px, ${offset.y}px) rotate(${offset.x / 24}deg)`;

  return (
    <div
      ref={rootRef}
      className={`card${offset.dragging ? " is-dragging" : ""}${exiting ? " is-exiting" : ""}`}
      style={{ transform }}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={reset}
    >
      <header className="card-header" data-swipe-any>
        <div className="card-title-row">
          <h2 className="card-title">{card.title}</h2>
          {card.revision > 1 && (
            <span className="badge is-clarify">まとめ直し済み v{card.revision}</span>
          )}
        </div>
        <p className="card-question">{card.question}</p>
        {card.revision_note?.trim() && (
          <p className="card-revision">
            <span className="card-revision-label">まとめ直し:</span> {card.revision_note}
          </p>
        )}
      </header>
      <div ref={bodyRef} className={`card-body${scrollable ? " is-scrollable" : ""}`}>
        <div ref={contentRef} className="card-body-content">
          <SwipeControl value={control}>{children}</SwipeControl>
        </div>
      </div>
      {preview && (
        <div
          className={`card-stamp is-${preview}`}
          style={{ opacity: progress }}
          aria-hidden="true"
        >
          {LABELS[preview]}
        </div>
      )}
    </div>
  );
}
