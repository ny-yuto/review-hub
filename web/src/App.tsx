import { useEffect, useState } from "react";
import { fetchMe } from "./api";

type State =
  | { status: "loading" }
  | { status: "ready"; email: string }
  | { status: "error"; message: string };

export function App() {
  const [state, setState] = useState<State>({ status: "loading" });

  useEffect(() => {
    fetchMe()
      .then((me) => setState({ status: "ready", email: me.email }))
      .catch((error: unknown) =>
        setState({
          status: "error",
          message: error instanceof Error ? error.message : String(error),
        }),
      );
  }, []);

  return (
    <main className="shell">
      <h1>Review Hub</h1>
      {state.status === "loading" && <p className="muted">読み込み中…</p>}
      {state.status === "ready" && (
        <>
          <p>
            <span className="muted">サインイン中</span>
            <br />
            <strong>{state.email}</strong>
          </p>
          <p className="muted">
            フェーズ0（接続確認）の画面です。バッチ一覧とカードデッキはフェーズ2で実装します。
          </p>
        </>
      )}
      {state.status === "error" && <p className="error">{state.message}</p>}
    </main>
  );
}
