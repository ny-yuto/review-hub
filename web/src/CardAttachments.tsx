import { useState } from "react";
import type { Card } from "../../shared/src";
import { imageUrl } from "./api";
import { cardImages, type GalleryImage, SLOT_LABELS } from "./gallery";
import { ImageLightbox } from "./ImageLightbox";

interface Props {
  card: Card;
  /** 本文の下に添える場合は見出しを付ける */
  heading?: string;
}

/**
 * 本文と一緒に見せるカードの画像。タップで全画面の拡大表示を開く。
 * 画像は button で包むので、タップがカードのスワイプ判定に取られない。
 */
export function CardAttachments({ card, heading }: Props) {
  const images = cardImages(card);
  const [openId, setOpenId] = useState<string | null>(null);
  const [pairSlot, setPairSlot] = useState<"before" | "after">("after");

  const before = images.find((image) => image.slot === "before");
  const after = images.find((image) => image.slot === "after");
  const attachments = images.filter((image) => image.slot === "attachment");
  const paired = before !== undefined && after !== undefined;
  const main = paired ? (pairSlot === "before" ? before : after) : (after ?? before);
  const openIndex = images.findIndex((image) => image.id === openId);

  if (images.length === 0) return null;

  return (
    <section className="card-attachments" aria-label={heading ?? "カードの画像"}>
      {heading && <h3 className="card-attachments-heading">{heading}</h3>}

      {main && (
        <div className="attachment-group">
          {paired ? (
            <div className="attachment-tabs" role="tablist" aria-label="変更前と変更後">
              {(["before", "after"] as const).map((value) => (
                <button
                  key={value}
                  type="button"
                  role="tab"
                  aria-selected={pairSlot === value}
                  className={pairSlot === value ? "attachment-tab is-selected" : "attachment-tab"}
                  onClick={() => setPairSlot(value)}
                >
                  {SLOT_LABELS[value]}
                </button>
              ))}
            </div>
          ) : (
            main.slot === "before" && (
              <p className="attachment-note">
                変更前の画像です。変更後の画像はまだ届いていません。
              </p>
            )
          )}
          <Preview image={main} onOpen={() => setOpenId(main.id)} />
        </div>
      )}

      {attachments.map((image) => (
        <Preview key={image.id} image={image} onOpen={() => setOpenId(image.id)} />
      ))}

      {openIndex >= 0 && (
        <ImageLightbox
          title={card.title}
          images={images}
          startIndex={openIndex}
          onClose={() => setOpenId(null)}
        />
      )}
    </section>
  );
}

function Preview({ image, onOpen }: { image: GalleryImage; onOpen: () => void }) {
  return (
    <button
      type="button"
      className="attachment-card"
      aria-label={`${image.alt}を拡大して見る`}
      onClick={onOpen}
    >
      <span className="attachment-frame">
        <img className="attachment-image" src={imageUrl(image.key)} alt="" draggable={false} />
        <span className="attachment-hint" aria-hidden="true">
          タップで拡大
        </span>
      </span>
      {image.caption && <span className="attachment-caption">{image.caption}</span>}
    </button>
  );
}
