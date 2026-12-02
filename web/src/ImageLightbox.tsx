import { type PointerEvent, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { imageUrl } from "./api";
import { type GalleryImage, SLOT_LABELS, stepIndex, swipeStep } from "./gallery";
import { usePinchZoom } from "./usePinchZoom";

interface Props {
  title: string;
  images: GalleryImage[];
  startIndex: number;
  onClose: () => void;
}

/** 拡大表示の中のポインター操作を、カード（React のツリー上の親）のスワイプ判定に渡さない。 */
const stop = (event: PointerEvent) => event.stopPropagation();

/**
 * カードの画像を全画面で見る。ピンチとダブルタップで拡大し、拡大中はドラッグで動かせる。
 * 複数枚あれば ‹ › か横に払って切り替える。
 *
 * - カードは transform で動くので、position: fixed が効くよう body の直下に描く。
 * - 開いている間は、デッキのキーボード操作（矢印キーで判定など）が働かないよう、
 *   window のキャプチャ段階でキー入力を受けて、それより先に伝えない。
 */
export function ImageLightbox({ title, images, startIndex, onClose }: Props) {
  const [index, setIndex] = useState(() => stepIndex(startIndex, 0, images.length));
  const closeRef = useRef<HTMLButtonElement>(null);
  const image = images[index];
  const count = images.length;

  const go = (step: number) => setIndex((current) => stepIndex(current, step, count));

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        onClose();
      } else if (event.key === "ArrowLeft") {
        setIndex((current) => stepIndex(current, -1, count));
      } else if (event.key === "ArrowRight") {
        setIndex((current) => stepIndex(current, 1, count));
      } else if (
        event.key === "ArrowUp" ||
        event.key === "ArrowDown" ||
        event.key === "?" ||
        event.key === "Backspace"
      ) {
        // 拡大表示を開いている間は、デッキ側の判定ショートカットを無効にする。
        // Enter や Space などは閉じボタン等の操作にそのまま通す。
      } else {
        return;
      }
      event.preventDefault();
      event.stopImmediatePropagation();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [count, onClose]);

  // 開いたら閉じるボタンに、閉じたら開く前の要素（タップした画像）にフォーカスを戻す。
  useEffect(() => {
    const previous = document.activeElement;
    closeRef.current?.focus();
    return () => {
      if (previous instanceof HTMLElement) previous.focus();
    };
  }, []);

  if (!image) return null;

  const before = images.find((item) => item.slot === "before");
  const after = images.find((item) => item.slot === "after");
  const showPair = before !== undefined && after !== undefined && image.label !== null;

  return createPortal(
    <div
      className="lightbox"
      role="dialog"
      aria-modal="true"
      aria-label={`${title}の画像`}
      onPointerDown={stop}
      onPointerMove={stop}
      onPointerUp={stop}
      onPointerCancel={stop}
    >
      <div className="lightbox-bar">
        <div className="lightbox-titles">
          <span className="lightbox-title">{title}</span>
          {count > 1 && (
            <span className="lightbox-counter" aria-live="polite">
              {index + 1} / {count}
            </span>
          )}
        </div>
        <button ref={closeRef} type="button" className="lightbox-close" onClick={onClose}>
          閉じる
        </button>
      </div>

      {showPair && (
        <div className="lightbox-tabs" role="tablist" aria-label="変更前と変更後">
          {[before, after].map((item) => (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={item.id === image.id}
              className={item.id === image.id ? "lightbox-tab is-selected" : "lightbox-tab"}
              onClick={() => setIndex(images.indexOf(item))}
            >
              {item.slot === "before" ? SLOT_LABELS.before : SLOT_LABELS.after}
            </button>
          ))}
        </div>
      )}

      {/* 画像を切り替えたら拡大を解くため、画像ごとに作り直す。 */}
      <LightboxStage key={image.id} image={image} onSwipe={(dx, dy) => go(swipeStep(dx, dy))} />

      {count > 1 && (
        <>
          <button
            type="button"
            className="lightbox-nav is-prev"
            aria-label="前の画像"
            disabled={index === 0}
            onClick={() => go(-1)}
          >
            ‹
          </button>
          <button
            type="button"
            className="lightbox-nav is-next"
            aria-label="次の画像"
            disabled={index === count - 1}
            onClick={() => go(1)}
          >
            ›
          </button>
        </>
      )}

      {image.caption && <p className="lightbox-caption">{image.caption}</p>}
    </div>,
    document.body,
  );
}

function LightboxStage({
  image,
  onSwipe,
}: {
  image: GalleryImage;
  onSwipe: (dx: number, dy: number) => void;
}) {
  const zoom = usePinchZoom({ onSwipe });
  return (
    <div className="lightbox-body">
      <div
        ref={zoom.ref}
        className={zoom.zoomed ? "lightbox-stage is-zoomed" : "lightbox-stage"}
        {...zoom.handlers}
      >
        <img
          className={zoom.animate ? "lightbox-image is-animated" : "lightbox-image"}
          src={imageUrl(image.key)}
          alt={image.alt}
          draggable={false}
          style={zoom.imageStyle}
        />
      </div>
      {zoom.zoomed && (
        <button type="button" className="lightbox-reset" onClick={zoom.reset}>
          等倍に戻す
        </button>
      )}
    </div>
  );
}
