import { useEffect, useState } from "react";
import { type Card, LIMITS, REJECT_REASONS, type RejectReasonCode } from "../../shared/src";

interface Props {
  card: Card;
  onSubmit: (reasons: RejectReasonCode[], note: string) => void;
  onCancel: () => void;
}

/** ソフトウェアキーボードが出ている間、その高さを返す。シートがキーボードに隠れないようにする。 */
function useKeyboardInset(): number {
  const [inset, setInset] = useState(0);
  useEffect(() => {
    const viewport = window.visualViewport;
    if (!viewport) return;
    const update = () =>
      setInset(Math.max(0, window.innerHeight - viewport.height - viewport.offsetTop));
    update();
    viewport.addEventListener("resize", update);
    viewport.addEventListener("scroll", update);
    return () => {
      viewport.removeEventListener("resize", update);
      viewport.removeEventListener("scroll", update);
    };
  }, []);
  return inset;
}

/** 差し戻しの理由と指示を入力するボトムシート。理由を1つも選ばなくても送信できる。 */
export function RejectSheet({ card, onSubmit, onCancel }: Props) {
  const [reasons, setReasons] = useState<RejectReasonCode[]>([]);
  const [note, setNote] = useState("");
  const inset = useKeyboardInset();

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onCancel();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onCancel]);

  const toggle = (code: RejectReasonCode) =>
    setReasons((current) =>
      current.includes(code) ? current.filter((c) => c !== code) : [...current, code],
    );

  return (
    <div className="sheet-layer">
      <button type="button" className="sheet-backdrop" aria-label="キャンセル" onClick={onCancel} />
      <form
        className="sheet"
        style={{ bottom: inset }}
        aria-label="差し戻しの理由"
        onSubmit={(event) => {
          event.preventDefault();
          onSubmit(reasons, note);
        }}
      >
        <p className="sheet-title">差し戻す理由</p>
        <p className="sheet-target">{card.title}</p>
        <div className="chips">
          {REJECT_REASONS.map((reason) => {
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
          placeholder="どう直してほしいか（任意）"
          value={note}
          onChange={(event) => setNote(event.target.value)}
        />
        <div className="sheet-actions">
          <button type="button" className="button" onClick={onCancel}>
            キャンセル
          </button>
          <button type="submit" className="button is-reject">
            差し戻す
          </button>
        </div>
      </form>
    </div>
  );
}
