import { useEffect, useState } from "react";
import {
  type Card,
  type CardStatus,
  CLARIFY_REASONS,
  type Decisions,
  LIMITS,
  REJECT_REASONS,
} from "../../shared/src";
import { fetchExport, putGeneralNote } from "./api";

interface Props {
  batchId: string;
  cards: Card[];
  initialNote: string;
  /** 判定をやり直す（そのカードを未判定に戻してデッキに戻る） */
  onRedo: (card: Card) => void;
  onError: (message: string) => void;
}

export const STATUS_LABELS: Record<CardStatus, string> = {
  pending: "未判定",
  approved: "承認",
  rejected: "差し戻し",
  skipped: "スキップ",
  clarify: "説明し直し",
};

const reasonLabel = (code: string): string =>
  REJECT_REASONS.find((reason) => reason.code === code)?.label ?? code;

const clarifyLabel = (code: string): string =>
  CLARIFY_REASONS.find((reason) => reason.code === code)?.label ?? code;

/** 結果の件数を出す判定の並び */
const DECIDED_STATUSES = ["approved", "rejected", "clarify", "skipped"] as const;

/** 差し戻しと説明し直しの、理由とメモの1行 */
function decisionDetail(card: Card): string | null {
  const labels =
    card.status === "rejected"
      ? (card.reject_reasons ?? []).map(reasonLabel)
      : card.status === "clarify"
        ? (card.clarify_reasons ?? []).map(clarifyLabel)
        : null;
  if (labels === null) return null;
  return [...labels, card.note].filter(Boolean).join(" / ") || "理由の指定なし";
}

/** 全カードを判定した後の画面。結果、バッチ全体へのメモ、判定JSONのコピー。 */
export function Summary({ batchId, cards, initialNote, onRedo, onError }: Props) {
  const [note, setNote] = useState(initialNote);
  const [savedNote, setSavedNote] = useState(initialNote);
  const [saving, setSaving] = useState(false);
  const [exported, setExported] = useState<Decisions | null>(null);
  const [copied, setCopied] = useState(false);

  const count = (status: CardStatus) => cards.filter((card) => card.status === status).length;

  // コピーはタップの中で同期的に行う必要がある（iOS Safari はタップ後に通信を挟むと
  // クリップボードへの書き込みを拒否する）ので、判定JSONは先に取得しておく。
  // savedNote は、メモを保存したら取り直すために依存に入れている。
  // biome-ignore lint/correctness/useExhaustiveDependencies: savedNote は再取得のきっかけ
  useEffect(() => {
    let cancelled = false;
    setExported(null);
    fetchExport(batchId)
      .then((value) => {
        if (!cancelled) setExported(value);
      })
      .catch(() => {
        // 取得できなければコピーボタンを無効のままにする。
      });
    return () => {
      cancelled = true;
    };
  }, [batchId, savedNote]);

  const saveNote = async () => {
    if (note === savedNote || saving) return;
    setSaving(true);
    try {
      const batch = await putGeneralNote(batchId, note);
      const value = batch.general_note ?? "";
      setNote(value);
      setSavedNote(value);
    } catch (error) {
      onError(error instanceof Error ? error.message : String(error));
    } finally {
      setSaving(false);
    }
  };

  const copy = async () => {
    if (!exported) return;
    try {
      await navigator.clipboard.writeText(JSON.stringify(exported, null, 2));
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      onError("コピーできませんでした。");
    }
  };

  return (
    <div className="summary">
      <h2 className="summary-heading">判定が終わりました</h2>
      <dl className="summary-counts">
        {DECIDED_STATUSES.map((status) => (
          <div key={status} className={`summary-count is-${status}`}>
            <dt>{STATUS_LABELS[status]}</dt>
            <dd>{count(status)}</dd>
          </div>
        ))}
      </dl>

      <section className="summary-section">
        <h3>バッチ全体へのメモ</h3>
        <textarea
          className="textarea"
          rows={3}
          maxLength={LIMITS.maxNoteLength}
          placeholder="全体に共通する指示があれば（任意）"
          value={note}
          onChange={(event) => setNote(event.target.value)}
          onBlur={saveNote}
        />
        <div className="summary-row">
          <span className="muted">
            {saving ? "保存中…" : note === savedNote ? (savedNote ? "保存済み" : "") : "未保存"}
          </span>
          <button
            type="button"
            className="button"
            disabled={note === savedNote || saving}
            onClick={saveNote}
          >
            メモを保存
          </button>
        </div>
      </section>

      <section className="summary-section">
        <h3>エージェントへの受け渡し</h3>
        <p className="muted">
          セッションに「レビュー反映して」と伝えると、エージェントが判定を取得します。手動で渡す場合は判定JSONをコピーしてください。
        </p>
        {count("clarify") > 0 && (
          <p className="summary-callout">
            「説明し直し」のカードが {count("clarify")}{" "}
            件あります。「レビュー反映して」と伝えると、エージェントがこのバッチの中でカードを書き直すので、ここでもう一度判定できます。
          </p>
        )}
        <button
          type="button"
          className="button is-wide"
          disabled={!exported || note !== savedNote}
          onClick={copy}
        >
          {copied ? "コピーしました" : "判定JSONをコピー"}
        </button>
      </section>

      <section className="summary-section">
        <h3>カードごとの判定</h3>
        <ul className="summary-cards">
          {cards.map((card) => (
            <li key={card.id} className="summary-card">
              <div className="summary-card-main">
                <span className={`badge is-${card.status}`}>{STATUS_LABELS[card.status]}</span>
                <span className="summary-card-title">{card.title}</span>
              </div>
              {decisionDetail(card) !== null && (
                <p className="summary-card-detail">{decisionDetail(card)}</p>
              )}
              <button type="button" className="link-button" onClick={() => onRedo(card)}>
                判定し直す
              </button>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
