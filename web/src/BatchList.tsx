import { useEffect, useState } from "react";
import type { BatchSummary } from "../../shared/src";
import { fetchBatches } from "./api";
import { navigate } from "./router";

type Load =
  | { status: "loading" }
  | { status: "ready"; batches: BatchSummary[] }
  | { status: "error"; message: string };

const dateFormat = new Intl.DateTimeFormat("ja-JP", {
  month: "numeric",
  day: "numeric",
  hour: "2-digit",
  minute: "2-digit",
});

/** 一覧に出すバッチの状態の文言と、バッジの見た目 */
function statusBadge(batch: BatchSummary): { text: string; className: string } {
  if (batch.counts.pending > 0) {
    return { text: `残り ${batch.counts.pending} 件`, className: "badge is-pending" };
  }
  if (batch.counts.clarify > 0 && batch.status !== "delivered") {
    return { text: `説明し直し ${batch.counts.clarify} 件`, className: "badge is-clarify" };
  }
  return { text: batch.status === "delivered" ? "取得済み" : "判定済み", className: "badge" };
}

/** バッチ一覧。未判定のあるバッチが上に来る（並びは API が決める）。 */
export function BatchList() {
  const [load, setLoad] = useState<Load>({ status: "loading" });
  const [repo, setRepo] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    const run = () =>
      fetchBatches()
        .then((batches) => {
          if (!cancelled) setLoad({ status: "ready", batches });
        })
        .catch((error: unknown) => {
          if (!cancelled) {
            setLoad({
              status: "error",
              message: error instanceof Error ? error.message : String(error),
            });
          }
        });
    void run();
    // 別のアプリから戻ってきたときに、新しいバッチが見えるよう取り直す。
    const onVisible = () => {
      if (document.visibilityState === "visible") void run();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      cancelled = true;
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, []);

  const batches = load.status === "ready" ? load.batches : [];
  const repos = [...new Set(batches.map((batch) => batch.repo))].sort();
  const selectedRepo = repo !== null && repos.includes(repo) ? repo : null;
  const visible = selectedRepo ? batches.filter((batch) => batch.repo === selectedRepo) : batches;

  return (
    <div className="screen">
      <header className="topbar">
        <h1 className="topbar-app">Review Hub</h1>
      </header>
      <main className="scroll">
        {load.status === "loading" && <p className="muted pad">読み込み中…</p>}
        {load.status === "error" && (
          <div className="pad">
            <p className="error">{load.message}</p>
            <button type="button" className="button" onClick={() => window.location.reload()}>
              再読み込み
            </button>
          </div>
        )}
        {load.status === "ready" && batches.length === 0 && (
          <p className="muted pad">
            まだバッチがありません。エージェントがカードを投稿すると、ここに表示されます。
          </p>
        )}

        {repos.length > 1 && (
          <div className="chips filter" role="toolbar" aria-label="リポジトリで絞り込む">
            <button
              type="button"
              className={selectedRepo === null ? "chip is-selected" : "chip"}
              aria-pressed={selectedRepo === null}
              onClick={() => setRepo(null)}
            >
              すべて
            </button>
            {repos.map((name) => (
              <button
                key={name}
                type="button"
                className={selectedRepo === name ? "chip is-selected" : "chip"}
                aria-pressed={selectedRepo === name}
                onClick={() => setRepo(name)}
              >
                {name}
              </button>
            ))}
          </div>
        )}

        <ul className="batch-list">
          {visible.map((batch) => {
            const href = `/batches/${encodeURIComponent(batch.id)}`;
            const badge = statusBadge(batch);
            return (
              <li key={batch.id}>
                <a
                  className="batch"
                  href={href}
                  onClick={(event) => {
                    event.preventDefault();
                    navigate(href);
                  }}
                >
                  <span className="batch-repo">
                    {batch.repo}
                    {batch.branch ? ` · ${batch.branch}` : ""}
                  </span>
                  <span className="batch-title">{batch.title}</span>
                  <span className="batch-meta">
                    <span className={badge.className}>{badge.text}</span>
                    <span className="muted">
                      全 {batch.card_count} 件 · {dateFormat.format(new Date(batch.created_at))}
                    </span>
                  </span>
                </a>
              </li>
            );
          })}
        </ul>
      </main>
    </div>
  );
}
