import { useCallback, useEffect, useRef, useState } from "react";
import type {
  BatchDetail,
  Card,
  ClarifyReasonCode,
  DecisionInput,
  RejectReasonCode,
} from "../../shared/src";
import { fetchBatch, postDecision, postUndo } from "./api";
import { CardBody } from "./CardBody";
import { ClarifySheet } from "./ClarifySheet";
import { RejectSheet } from "./RejectSheet";
import { navigate } from "./router";
import { Summary } from "./Summary";
import { type ExitAction, SwipeCard } from "./SwipeCard";

type Load =
  | { status: "loading" }
  | { status: "ready"; batch: BatchDetail }
  | { status: "error"; message: string };

const errorMessage = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

export function Deck({ batchId }: { batchId: string }) {
  const [load, setLoad] = useState<Load>({ status: "loading" });

  useEffect(() => {
    let cancelled = false;
    setLoad({ status: "loading" });
    fetchBatch(batchId)
      .then((batch) => {
        if (!cancelled) setLoad({ status: "ready", batch });
      })
      .catch((error: unknown) => {
        if (!cancelled) setLoad({ status: "error", message: errorMessage(error) });
      });
    return () => {
      cancelled = true;
    };
  }, [batchId]);

  if (load.status === "ready") return <DeckView key={load.batch.id} batch={load.batch} />;
  return (
    <div className="screen">
      <TopBar title="" subtitle="" />
      <main className="center">
        {load.status === "loading" ? (
          <p className="muted">読み込み中…</p>
        ) : (
          <>
            <p className="error">{load.message}</p>
            <button type="button" className="button" onClick={() => window.location.reload()}>
              再読み込み
            </button>
          </>
        )}
      </main>
    </div>
  );
}

function TopBar({ title, subtitle }: { title: string; subtitle: string }) {
  return (
    <header className="topbar">
      <a
        className="topbar-back"
        href="/"
        aria-label="バッチ一覧に戻る"
        onClick={(event) => {
          event.preventDefault();
          navigate("/");
        }}
      >
        ‹ 一覧
      </a>
      <div className="topbar-titles">
        <span className="topbar-subtitle">{subtitle}</span>
        <span className="topbar-title">{title}</span>
      </div>
    </header>
  );
}

/** 出ていくアニメーションの長さ（ms）。CSS の .card.is-exiting と合わせる。 */
const EXIT_MS = 200;

interface Exit {
  card: Card;
  action: ExitAction;
  input: DecisionInput;
}

/** 理由を聞くシート。差し戻しと説明し直しのときだけ開く。 */
interface Sheet {
  kind: "reject" | "clarify";
  card: Card;
}

function DeckView({ batch }: { batch: BatchDetail }) {
  const [cards, setCards] = useState<Card[]>(batch.cards);
  /** この画面で判定した順のカードID。「戻る」で新しいものから取り消す。 */
  const [history, setHistory] = useState<string[]>([]);
  const [exit, setExit] = useState<Exit | null>(null);
  const [sheet, setSheet] = useState<Sheet | null>(null);
  const [interactive, setInteractive] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const toastTimer = useRef<number | undefined>(undefined);

  // 未判定の先頭を表示する。途中で閉じても、次に開けば続きのカードから始まる。
  const pending = cards.filter((card) => card.status === "pending");
  const current = pending[0];
  const decidedCount = cards.length - pending.length;

  const showToast = useCallback((message: string) => {
    setToast(message);
    window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToast(null), 4000);
  }, []);

  const patchCard = useCallback((cardId: string, next: Card) => {
    setCards((list) => list.map((card) => (card.id === cardId ? next : card)));
  }, []);

  /** 判定を画面に先に反映してから保存する。失敗したら元に戻す。 */
  const commit = useCallback(
    async (card: Card, input: DecisionInput) => {
      const rejected = input.status === "rejected";
      const clarify = input.status === "clarify";
      patchCard(card.id, {
        ...card,
        status: input.status,
        reject_reasons: rejected ? (input.reject_reasons ?? []) : null,
        clarify_reasons: clarify ? (input.clarify_reasons ?? []) : null,
        // 指示のメモは、差し戻しと説明し直しのときだけ残す（サーバーと同じ規則）。
        note: rejected || clarify ? input.note?.trim() || null : null,
        decided_at: new Date().toISOString(),
      });
      setHistory((list) => [...list.filter((id) => id !== card.id), card.id]);
      try {
        const result = await postDecision(card.id, input);
        patchCard(card.id, result.card);
      } catch (error) {
        patchCard(card.id, card);
        setHistory((list) => list.filter((id) => id !== card.id));
        showToast(`保存できませんでした。${errorMessage(error)}`);
      }
    },
    [patchCard, showToast],
  );

  // 出ていくアニメーションが終わってから判定を確定し、次のカードに進む。
  useEffect(() => {
    if (!exit) return;
    const timer = window.setTimeout(() => {
      setExit(null);
      setInteractive(false);
      void commit(exit.card, exit.input);
    }, EXIT_MS);
    return () => window.clearTimeout(timer);
  }, [exit, commit]);

  const busy = exit !== null || sheet !== null;

  const act = useCallback(
    (action: ExitAction) => {
      if (!current || busy) return;
      if (action === "reject" || action === "clarify") {
        // 差し戻しと説明し直しのときだけ理由を聞く。承認とスキップは確認なしで即確定する。
        setSheet({ kind: action, card: current });
        return;
      }
      setExit({
        card: current,
        action,
        input: { status: action === "approve" ? "approved" : "skipped" },
      });
    },
    [current, busy],
  );

  const submitReject = (reasons: RejectReasonCode[], note: string) => {
    if (!sheet) return;
    setExit({
      card: sheet.card,
      action: "reject",
      input: { status: "rejected", reject_reasons: reasons, note },
    });
    setSheet(null);
  };

  const submitClarify = (reasons: ClarifyReasonCode[], note: string) => {
    if (!sheet) return;
    setExit({
      card: sheet.card,
      action: "clarify",
      input: { status: "clarify", clarify_reasons: reasons, note },
    });
    setSheet(null);
  };

  const closeSheet = useCallback(() => setSheet(null), []);

  const undoCard = useCallback(
    async (card: Card) => {
      patchCard(card.id, {
        ...card,
        status: "pending",
        reject_reasons: null,
        clarify_reasons: null,
        note: null,
        decided_at: null,
      });
      setHistory((list) => list.filter((id) => id !== card.id));
      setInteractive(false);
      try {
        const result = await postUndo(card.id);
        patchCard(card.id, result.card);
      } catch (error) {
        patchCard(card.id, card);
        showToast(`取り消せませんでした。${errorMessage(error)}`);
      }
    },
    [patchCard, showToast],
  );

  // 直前の判定。この画面での履歴がなければ（開き直した直後など）、判定時刻が最も新しいカード。
  const lastDecided: Card | undefined =
    cards.find((card) => card.id === history[history.length - 1] && card.status !== "pending") ??
    cards
      .filter((card) => card.status !== "pending")
      .sort((a, b) => (b.decided_at ?? "").localeCompare(a.decided_at ?? ""))[0];

  const undo = useCallback(() => {
    if (busy || !lastDecided) return;
    void undoCard(lastDecided);
  }, [busy, lastDecided, undoCard]);

  // PC で確認するときのためのキーボード操作。
  // 画像の拡大表示を開いている間は、拡大表示がキー入力を先に受けて止める（ImageLightbox）。
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (sheet || event.metaKey || event.ctrlKey || event.altKey) return;
      const target = event.target as Element | null;
      if (target?.closest("input, textarea, select")) return;
      if (event.key === "ArrowRight") act("approve");
      else if (event.key === "ArrowLeft") act("reject");
      else if (event.key === "ArrowUp") act("skip");
      else if (event.key === "ArrowDown" || event.key === "?") act("clarify");
      else if (event.key === "Backspace") undo();
      else return;
      event.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [act, undo, sheet]);

  return (
    <div className="screen">
      <TopBar title={batch.title} subtitle={batch.repo} />

      {current ? (
        <>
          <main className="deck">
            <SwipeCard
              key={current.id}
              card={current}
              exiting={exit?.card.id === current.id ? exit.action : null}
              disabled={busy}
              onAction={act}
            >
              <CardBody card={current} interactive={interactive} />
            </SwipeCard>
          </main>

          <footer className="actions">
            <div className="actions-meta">
              <button
                type="button"
                className="link-button"
                disabled={busy || !lastDecided}
                onClick={undo}
              >
                ↩ 戻る
              </button>
              <span className="progress">
                {decidedCount + 1} / {cards.length}
              </span>
              {current.kind === "html" ? (
                <button
                  type="button"
                  className={interactive ? "link-button is-on" : "link-button"}
                  aria-pressed={interactive}
                  onClick={() => setInteractive((value) => !value)}
                >
                  {interactive ? "操作をやめる" : "中身を操作"}
                </button>
              ) : (
                <span className="actions-spacer" />
              )}
            </div>
            <button
              type="button"
              className="clarify-trigger"
              disabled={busy}
              onClick={() => act("clarify")}
            >
              <span aria-hidden="true">？</span> 内容が分かりにくい・説明し直しを依頼
            </button>
            <div className="actions-buttons">
              <button
                type="button"
                className="action is-reject"
                disabled={busy}
                onClick={() => act("reject")}
              >
                <span aria-hidden="true">←</span> 差し戻し
              </button>
              <button
                type="button"
                className="action is-skip"
                disabled={busy}
                onClick={() => act("skip")}
              >
                <span aria-hidden="true">↑</span> スキップ
              </button>
              <button
                type="button"
                className="action is-approve"
                disabled={busy}
                onClick={() => act("approve")}
              >
                承認 <span aria-hidden="true">→</span>
              </button>
            </div>
          </footer>
        </>
      ) : (
        <main className="scroll">
          <Summary
            batchId={batch.id}
            cards={cards}
            initialNote={batch.general_note ?? ""}
            onRedo={(card) => void undoCard(card)}
            onError={showToast}
          />
        </main>
      )}

      {sheet?.kind === "reject" && (
        <RejectSheet card={sheet.card} onSubmit={submitReject} onCancel={closeSheet} />
      )}
      {sheet?.kind === "clarify" && (
        <ClarifySheet card={sheet.card} onSubmit={submitClarify} onCancel={closeSheet} />
      )}
      {toast && (
        <div className="toast" role="alert">
          {toast}
        </div>
      )}
    </div>
  );
}
