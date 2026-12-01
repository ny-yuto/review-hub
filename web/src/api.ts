import {
  type BatchDetail,
  type BatchSummary,
  type Card,
  type DecisionInput,
  type Decisions,
  errorResponseSchema,
} from "../../shared/src";

/** API の呼び出しに失敗したときのエラー。画面にはこの message をそのまま出す。 */
export class ApiError extends Error {}

async function request<T>(path: string, init?: { method: string; body?: unknown }): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, {
      method: init?.method ?? "GET",
      headers: init?.body === undefined ? undefined : { "content-type": "application/json" },
      body: init?.body === undefined ? undefined : JSON.stringify(init.body),
    });
  } catch {
    // Access のセッションが切れると、ログイン画面へのリダイレクトで fetch 自体が失敗する。
    throw new ApiError("通信できませんでした。再読み込みしてサインインし直してください。");
  }
  let body: unknown;
  try {
    body = await res.json();
  } catch {
    throw new ApiError(
      res.ok
        ? "応答を読み取れませんでした。再読み込みしてください。"
        : `エラーが発生しました（HTTP ${res.status}）`,
    );
  }
  if (!res.ok) {
    const parsed = errorResponseSchema.safeParse(body);
    throw new ApiError(
      parsed.success ? parsed.data.error : `エラーが発生しました（HTTP ${res.status}）`,
    );
  }
  return body as T;
}

export const fetchBatches = () =>
  request<{ batches: BatchSummary[] }>("/api/batches?limit=100").then((r) => r.batches);

export const fetchBatch = (id: string) =>
  request<BatchDetail>(`/api/batches/${encodeURIComponent(id)}`);

export interface DecisionResult {
  card: Card;
  batch: BatchSummary;
}

export const postDecision = (cardId: string, input: DecisionInput) =>
  request<DecisionResult>(`/api/cards/${encodeURIComponent(cardId)}/decision`, {
    method: "POST",
    body: input,
  });

export const postUndo = (cardId: string) =>
  request<DecisionResult>(`/api/cards/${encodeURIComponent(cardId)}/undo`, { method: "POST" });

export const putGeneralNote = (batchId: string, generalNote: string) =>
  request<BatchSummary>(`/api/batches/${encodeURIComponent(batchId)}/note`, {
    method: "PUT",
    body: { general_note: generalNote },
  });

export const fetchExport = (batchId: string) =>
  request<Decisions>(`/api/batches/${encodeURIComponent(batchId)}/export`);

export const frameUrl = (cardId: string) => `/api/cards/${encodeURIComponent(cardId)}/frame`;

export const imageUrl = (key: string) => `/api/images/${encodeURIComponent(key)}`;
