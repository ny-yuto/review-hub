import { useEffect, useRef, useState } from "react";
import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { type Card, FRAME_HEIGHT_MESSAGE, FRAME_MAX_HEIGHT } from "../../shared/src";
import { frameUrl } from "./api";
import { CardAttachments } from "./CardAttachments";
import { hasCardImages, isPureImageCard } from "./gallery";
import { ImageViewer } from "./ImageViewer";

interface Props {
  card: Card;
  /** true の間だけ、HTMLカードの中身を直接操作できる */
  interactive: boolean;
}

/** 本文の下に添える画像の見出し */
const ATTACHMENTS_HEADING = "添付画像";

/**
 * カードの本文。
 * - 画像だけの image カードは、表示領域いっぱいのビューアで見せる。
 * - それ以外は縦にスクロールする1列にまとめる。image カードは画像が上、本文が下。
 *   text / html カードは本文が上、添付画像が下。画像はタップで全画面に拡大できる。
 */
export function CardBody({ card, interactive }: Props) {
  if (isPureImageCard(card)) return <ImageViewer card={card} />;

  const hasImages = hasCardImages(card);
  const body = card.body?.trim() ? card.body : null;

  if (card.kind === "image") {
    return (
      <>
        {hasImages ? (
          <CardAttachments card={card} />
        ) : (
          <div className="card-placeholder">
            <p>このカードの画像はまだ届いていません。</p>
          </div>
        )}
        {body && <TextBody body={body} />}
      </>
    );
  }

  return (
    <>
      {card.kind === "html" ? (
        <HtmlFrame card={card} interactive={interactive} fitContent={hasImages} />
      ) : (
        <TextBody body={card.body ?? ""} />
      )}
      {hasImages && <CardAttachments card={card} heading={ATTACHMENTS_HEADING} />}
    </>
  );
}

/**
 * HTMLカード。エージェントが生成した信頼できない入力として扱う。
 * - sandbox は allow-scripts のみ。親ページの Cookie や API には触れられない。
 * - 本文は親の DOM に入れず、/api/cards/:id/frame を iframe で読む。
 * - 既定では iframe にタッチを渡さない。スクロールとスワイプ判定は親側で扱い、
 *   カードの中身が判定の操作を横取りしたり偽装したりできないようにする。
 */
function HtmlFrame({
  card,
  interactive,
  fitContent,
}: Props & {
  /** true なら本文の高さに合わせる（下に添付画像を続けるため、表示領域いっぱいには広げない） */
  fitContent: boolean;
}) {
  const ref = useRef<HTMLIFrameElement>(null);
  const [height, setHeight] = useState(0);

  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (event.source !== ref.current?.contentWindow) return;
      const data: unknown = event.data;
      if (typeof data !== "object" || data === null) return;
      const { type, height: reported } = data as { type?: unknown; height?: unknown };
      if (type !== FRAME_HEIGHT_MESSAGE) return;
      if (typeof reported !== "number" || !Number.isFinite(reported)) return;
      setHeight(Math.min(Math.max(reported, 0), FRAME_MAX_HEIGHT));
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, []);

  return (
    <iframe
      ref={ref}
      className={interactive ? "card-frame is-interactive" : "card-frame"}
      title={card.title}
      sandbox="allow-scripts"
      referrerPolicy="no-referrer"
      src={frameUrl(card.id)}
      style={{
        // 本文だけなら、短くても表示領域いっぱいに広げ、長ければ本文の高さに合わせる。
        // 添付画像が続く場合は、余白で画像が画面の外へ押し出されないよう本文の高さに合わせる。
        height: fitContent
          ? `${Math.max(height, 120)}px`
          : `max(var(--body-height, 100%), ${height}px)`,
      }}
    />
  );
}

/**
 * テキストカード。react-markdown は Markdown を React 要素に変換し、
 * 生の HTML は描画しない（文字として出る）ので、本文が DOM に直接入ることはない。
 * 外部への通信を起こさないよう、画像は描画しない。
 */
function TextBody({ body }: { body: string }) {
  return (
    <div className="markdown">
      <Markdown
        remarkPlugins={[remarkGfm]}
        disallowedElements={["img"]}
        components={{
          a: ({ href, children }) => (
            <a href={href} target="_blank" rel="noopener noreferrer">
              {children}
            </a>
          ),
        }}
      >
        {body}
      </Markdown>
    </div>
  );
}
