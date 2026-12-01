import { useEffect, useRef, useState } from "react";
import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { type Card, FRAME_HEIGHT_MESSAGE, FRAME_MAX_HEIGHT } from "../../shared/src";
import { frameUrl } from "./api";

interface Props {
  card: Card;
  /** true の間だけ、HTMLカードの中身を直接操作できる */
  interactive: boolean;
}

export function CardBody({ card, interactive }: Props) {
  if (card.kind === "html") return <HtmlFrame card={card} interactive={interactive} />;
  if (card.kind === "text") return <TextBody body={card.body ?? ""} />;
  return (
    <div className="card-placeholder">
      <p>このカードの画像はまだ届いていません。</p>
    </div>
  );
}

/**
 * HTMLカード。エージェントが生成した信頼できない入力として扱う。
 * - sandbox は allow-scripts のみ。親ページの Cookie や API には触れられない。
 * - 本文は親の DOM に入れず、/api/cards/:id/frame を iframe で読む。
 * - 既定では iframe にタッチを渡さない。スクロールとスワイプ判定は親側で扱い、
 *   カードの中身が判定の操作を横取りしたり偽装したりできないようにする。
 */
function HtmlFrame({ card, interactive }: Props) {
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
      // 本文が短くても表示領域いっぱいに広げ、長ければ本文の高さに合わせる。
      style={{ height: `max(var(--body-height, 100%), ${height}px)` }}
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
