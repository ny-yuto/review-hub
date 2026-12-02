import { useContext, useState } from "react";
import type { Card } from "../../shared/src";
import { imageUrl } from "./api";
import { SLOT_LABELS } from "./gallery";
import { SwipeControl } from "./SwipeCard";
import { usePinchZoom } from "./usePinchZoom";

/**
 * 画像だけのカード。before があればタブで切り替えられる。
 * ピンチとダブルタップで拡大し、拡大中はドラッグで動かせる。
 * 拡大していないときの1本指の動きは、カードのスワイプ判定にそのまま渡す。
 */
export function ImageViewer({ card }: { card: Card }) {
  const swipe = useContext(SwipeControl);
  const zoom = usePinchZoom({ onTakeOver: swipe.cancel });
  const [selected, setSelected] = useState<"before" | "after">("after");

  const hasAfter = card.image_key !== null;
  const hasBefore = card.before_image_key !== null;

  if (!hasAfter && !hasBefore) {
    return (
      <div className="card-placeholder">
        <p>このカードの画像はまだ届いていません。</p>
      </div>
    );
  }

  // 変更前だけが届いている場合は、変更前を出す（変更後は届いてから）。
  const slot = hasAfter && hasBefore ? selected : hasAfter ? "after" : "before";
  const key = slot === "before" ? card.before_image_key : card.image_key;

  return (
    <div className="viewer">
      {hasAfter && hasBefore && (
        <div className="viewer-tabs" role="tablist" aria-label="変更前と変更後">
          {(["before", "after"] as const).map((value) => (
            <button
              key={value}
              type="button"
              role="tab"
              aria-selected={slot === value}
              className={slot === value ? "viewer-tab is-selected" : "viewer-tab"}
              onClick={() => {
                setSelected(value);
                zoom.reset();
              }}
            >
              {SLOT_LABELS[value]}
            </button>
          ))}
        </div>
      )}
      {!hasAfter && (
        <p className="viewer-note">変更前の画像です。変更後の画像はまだ届いていません。</p>
      )}
      <div
        ref={zoom.ref}
        className={zoom.zoomed ? "viewer-stage is-zoomed" : "viewer-stage"}
        {...zoom.handlers}
      >
        {key && (
          <img
            className={zoom.animate ? "viewer-image is-animated" : "viewer-image"}
            src={imageUrl(key)}
            alt={hasBefore ? `${card.title}（${SLOT_LABELS[slot]}）` : card.title}
            draggable={false}
            style={zoom.imageStyle}
          />
        )}
      </div>
      {zoom.zoomed && (
        <button type="button" className="viewer-reset" onClick={zoom.reset}>
          等倍に戻す
        </button>
      )}
    </div>
  );
}
