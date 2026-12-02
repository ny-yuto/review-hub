import { useEffect, useState } from "react";
import { type Card, CLARIFY_REASONS, type ClarifyReasonCode, LIMITS } from "../../shared/src";
import { useKeyboardInset } from "./useKeyboardInset";

interface Props {
  card: Card;
  onSubmit: (reasons: ClarifyReasonCode[], note: string) => void;
  onCancel: () => void;
}

/**
 * 説明し直し（まとめ直し）を依頼するボトムシート。内容の可否ではなく、
 * カードの説明が分かりにくいときに使う。理由を1つも選ばなくても送信できる。
 */
export function ClarifySheet({ card, onSubmit, onCancel }: Props) {
  const [reasons, setReasons] = useState<ClarifyReasonCode[]>([]);
  const [note, setNote] = useState("");
  const inset = useKeyboardInset();

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onCancel();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onCancel]);

  const toggle = (code: ClarifyReasonCode) =>
    setReasons((current) =>
      current.includes(code) ? current.filter((c) => c !== code) : [...current, code],
    );

  return (
    <div className="sheet-layer">
      <button type="button" className="sheet-backdrop" aria-label="キャンセル" onClick={onCancel} />
      <form
        className="sheet"
        style={{ bottom: inset }}
        aria-label="説明し直しの依頼"
        onSubmit={(event) => {
          event.preventDefault();
          onSubmit(reasons, note);
        }}
      >
        <p className="sheet-title">説明し直しを依頼</p>
        <p className="sheet-target">{card.title}</p>
        <p className="sheet-note">
          内容は直さず、カードの説明をより分かりやすくまとめ直してもらいます
        </p>
        <div className="chips">
          {CLARIFY_REASONS.map((reason) => {
            const selected = reasons.includes(reason.code);
            return (
              <button
                key={reason.code}
                type="button"
                className={selected ? "chip is-selected" : "chip"}
                aria-pressed={selected}
                onClick={() => toggle(reason.code)}
              >
                {reason.label}
              </button>
            );
          })}
        </div>
        <textarea
          className="textarea"
          rows={3}
          maxLength={LIMITS.maxNoteLength}
          placeholder="どこが分かりにくいか・何を知りたいか（任意）"
          value={note}
          onChange={(event) => setNote(event.target.value)}
        />
        <div className="sheet-actions">
          <button type="button" className="button" onClick={onCancel}>
            キャンセル
          </button>
          <button type="submit" className="button is-clarify">
            まとめ直しを依頼
          </button>
        </div>
      </form>
    </div>
  );
}
