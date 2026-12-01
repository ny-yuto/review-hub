import { createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import {
  type AddCardImageResult,
  type BatchDetail,
  type BatchSummary,
  type Decisions,
  FRAME_HEIGHT_MESSAGE,
  LIMITS,
  type SubmitCardsResult,
} from "../../shared/src";
import { FRAME_HEIGHT_SCRIPT } from "../src/api";
import { createApp } from "../src/app";
import { purgeExpired, retentionDays } from "../src/services";
import { makeEnv, resolveKey, signToken } from "./helpers";

const app = createApp({ resolveKey });
const HOST = "review-hub.example.workers.dev";
const BASE = `https://${HOST}`;

async function http(method: string, path: string, body?: unknown): Promise<Response> {
  return app.request(
    `${BASE}${path}`,
    {
      method,
      headers: {
        "cf-access-jwt-assertion": await signToken(),
        ...(body === undefined ? {} : { "content-type": "application/json" }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    },
    makeEnv(),
  );
}

interface ToolResult {
  isError?: boolean;
  content: { type: string; text: string }[];
}

async function callTool(name: string, args: unknown): Promise<ToolResult> {
  const ctx = createExecutionContext();
  const res = await app.request(
    `${BASE}/mcp`,
    {
      method: "POST",
      headers: {
        host: HOST,
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
        "cf-access-jwt-assertion": await signToken(),
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: { name, arguments: args },
      }),
    },
    makeEnv(),
    ctx,
  );
  await waitOnExecutionContext(ctx);
  expect(res.status).toBe(200);
  const text = await res.text();
  const json = res.headers.get("content-type")?.includes("text/event-stream")
    ? (text.split("\n").find((line) => line.startsWith("data:")) ?? "").slice(5)
    : text;
  const message = JSON.parse(json) as { result?: ToolResult; error?: { message: string } };
  if (!message.result) throw new Error(`JSON-RPC error: ${message.error?.message}`);
  return message.result;
}

async function callOk<T>(name: string, args: unknown): Promise<T> {
  const result = await callTool(name, args);
  expect(result.isError, result.content[0]?.text).toBeFalsy();
  return JSON.parse(result.content[0]?.text ?? "") as T;
}

const sampleCards = [
  {
    title: "一覧テーブルのヘッダー",
    question: "列の並びと余白は自然か",
    kind: "html",
    body: "<table><tr><th>見積番号</th><th>金額</th></tr></table>",
    context: { files: ["src/features/estimates/List.tsx"] },
  },
  {
    title: "空の状態の文言",
    question: "「見積はまだありません」という文言でよいか",
    kind: "text",
    body: "> 見積はまだありません",
  },
  {
    title: "作成ボタンの位置",
    question: "作成ボタンは右上でよいか",
    kind: "html",
    body: "<button>作成</button>",
  },
];

function submit(repo: string, cards: unknown[] = sampleCards) {
  return callOk<SubmitCardsResult>("submit_cards", {
    repo,
    branch: "feature/estimates",
    title: "見積一覧画面の実装",
    summary: "一覧画面を追加した",
    cards,
  });
}

describe("投稿から判定の取得まで", () => {
  it("MCPで投稿し、APIで判定し、MCPで判定JSONを取得できる", async () => {
    const repo = "owner/flow";
    const submitted = await submit(repo);
    expect(submitted.card_count).toBe(3);
    expect(submitted.review_url).toBe(`${BASE}/batches/${submitted.batch_id}`);
    expect(submitted.cards.map((c) => c.seq)).toEqual([1, 2, 3]);
    const [first, second, third] = submitted.cards.map((c) => c.card_id) as [
      string,
      string,
      string,
    ];

    // 一覧と詳細
    const list = (await (await http("GET", `/api/batches?repo=${repo}`)).json()) as {
      batches: BatchSummary[];
    };
    expect(list.batches).toHaveLength(1);
    expect(list.batches[0]?.counts).toEqual({ pending: 3, approved: 0, rejected: 0, skipped: 0 });

    const detail = (await (
      await http("GET", `/api/batches/${submitted.batch_id}`)
    ).json()) as BatchDetail;
    expect(detail.status).toBe("open");
    expect(detail.cards.map((c) => c.title)).toEqual(sampleCards.map((c) => c.title));
    expect(detail.cards[0]?.context).toEqual({ files: ["src/features/estimates/List.tsx"] });

    // 判定の途中でも取得でき、取得済みにはならない
    await http("POST", `/api/cards/${first}/decision`, {
      status: "rejected",
      reject_reasons: ["layout"],
      note: "金額列は右寄せ。行の高さをもう少し詰める",
    });
    const partial = await callOk<Decisions>("get_decisions", { repo });
    expect(partial.batch_id).toBe(submitted.batch_id);
    expect(partial.summary).toEqual({ pending: 2, approved: 0, rejected: 1, skipped: 0 });
    expect(partial.status).toBe("open");

    // 残りを判定するとバッチが completed になる
    await http("POST", `/api/cards/${second}/decision`, { status: "approved" });
    const last = (await (
      await http("POST", `/api/cards/${third}/decision`, { status: "skipped" })
    ).json()) as { batch: BatchSummary };
    expect(last.batch.status).toBe("completed");
    expect(last.batch.completed_at).not.toBeNull();

    await http("PUT", `/api/batches/${submitted.batch_id}/note`, {
      general_note: "全体的にフォントサイズが小さい",
    });

    // export は状態を変えない
    const exported = (await (
      await http("GET", `/api/batches/${submitted.batch_id}/export`)
    ).json()) as Decisions;
    expect(exported.status).toBe("completed");

    // 判定JSON
    const decisions = await callOk<Decisions>("get_decisions", { repo });
    expect(decisions).toMatchObject({
      batch_id: submitted.batch_id,
      repo,
      title: "見積一覧画面の実装",
      summary: { approved: 1, rejected: 1, skipped: 1, pending: 0 },
      rejected: [
        {
          card_id: first,
          title: "一覧テーブルのヘッダー",
          question: "列の並びと余白は自然か",
          reasons: ["layout"],
          note: "金額列は右寄せ。行の高さをもう少し詰める",
          context: { files: ["src/features/estimates/List.tsx"] },
        },
      ],
      skipped: [{ card_id: third, title: "作成ボタンの位置" }],
      approved: [{ card_id: second, title: "空の状態の文言" }],
      general_note: "全体的にフォントサイズが小さい",
    });
    expect(decisions.status).toBe("delivered");

    // 取得済みのバッチは「未取得の最新」に出てこないが、batch_id を指定すれば取れる
    const again = await callOk<{ batch_id: string | null }>("get_decisions", { repo });
    expect(again.batch_id).toBeNull();
    const byId = await callOk<Decisions>("get_decisions", { batch_id: submitted.batch_id });
    expect(byId.batch_id).toBe(submitted.batch_id);

    // list_batches
    const batches = await callOk<{ batches: { batch_id: string; status: string }[] }>(
      "list_batches",
      { repo, status: "delivered" },
    );
    expect(batches.batches.map((b) => b.batch_id)).toEqual([submitted.batch_id]);
  });

  it("mark_delivered が false なら取得済みにしない", async () => {
    const repo = "owner/no-mark";
    const submitted = await submit(repo, sampleCards.slice(0, 1));
    await http("POST", `/api/cards/${submitted.cards[0]?.card_id}/decision`, {
      status: "approved",
    });
    const first = await callOk<Decisions>("get_decisions", { repo, mark_delivered: false });
    expect(first.status).toBe("completed");
    const second = await callOk<Decisions>("get_decisions", { repo });
    expect(second.status).toBe("delivered");
  });

  it("batch_id 省略時は、その repo の未取得バッチのうち最新を返す", async () => {
    const repo = "owner/latest";
    const older = await submit(repo, sampleCards.slice(0, 1));
    const newer = await submit(repo, sampleCards.slice(1, 2));
    await submit("owner/another", sampleCards.slice(0, 1));

    const decisions = await callOk<Decisions>("get_decisions", { repo });
    expect(decisions.batch_id).toBe(newer.batch_id);
    expect(decisions.batch_id).not.toBe(older.batch_id);
  });
});

describe("判定の保存", () => {
  it("同じ判定を2回送っても結果が変わらない", async () => {
    const submitted = await submit("owner/idempotent", sampleCards.slice(0, 2));
    const cardId = submitted.cards[0]?.card_id;
    const body = { status: "rejected", reject_reasons: ["copy", "layout"], note: "直して" };

    const first = (await (await http("POST", `/api/cards/${cardId}/decision`, body)).json()) as {
      card: { decided_at: string };
    };
    const second = (await (
      await http("POST", `/api/cards/${cardId}/decision`, {
        ...body,
        reject_reasons: ["layout", "copy"],
      })
    ).json()) as { card: { decided_at: string } };
    expect(second).toEqual(first);
  });

  it("理由を1つも選ばなくても差し戻せる", async () => {
    const submitted = await submit("owner/no-reason", sampleCards.slice(0, 1));
    const res = await http("POST", `/api/cards/${submitted.cards[0]?.card_id}/decision`, {
      status: "rejected",
    });
    expect(res.status).toBe(200);
    const exported = (await (
      await http("GET", `/api/batches/${submitted.batch_id}/export`)
    ).json()) as Decisions;
    expect(exported.rejected[0]).toMatchObject({ reasons: [], note: null });
  });

  it("承認に切り替えると差し戻しの理由とメモは消える", async () => {
    const submitted = await submit("owner/switch", sampleCards.slice(0, 1));
    const cardId = submitted.cards[0]?.card_id;
    await http("POST", `/api/cards/${cardId}/decision`, {
      status: "rejected",
      reject_reasons: ["color"],
      note: "薄い",
    });
    const res = (await (
      await http("POST", `/api/cards/${cardId}/decision`, { status: "approved", note: "残らない" })
    ).json()) as { card: { status: string; reject_reasons: unknown; note: unknown } };
    expect(res.card).toMatchObject({ status: "approved", reject_reasons: null, note: null });
  });

  it("取り消すと未判定に戻り、バッチも open に戻る", async () => {
    const submitted = await submit("owner/undo", sampleCards.slice(0, 1));
    const cardId = submitted.cards[0]?.card_id;
    await http("POST", `/api/cards/${cardId}/decision`, { status: "approved" });
    const undone = (await (await http("POST", `/api/cards/${cardId}/undo`)).json()) as {
      card: { status: string; decided_at: unknown };
      batch: BatchSummary;
    };
    expect(undone.card).toMatchObject({ status: "pending", decided_at: null });
    expect(undone.batch).toMatchObject({ status: "open", completed_at: null });
  });

  it("取得済みのバッチの判定を変えると、再び取得の対象になる", async () => {
    const repo = "owner/redeliver";
    const submitted = await submit(repo, sampleCards.slice(0, 1));
    const cardId = submitted.cards[0]?.card_id;
    await http("POST", `/api/cards/${cardId}/decision`, { status: "approved" });
    expect((await callOk<Decisions>("get_decisions", { repo })).status).toBe("delivered");

    await http("POST", `/api/cards/${cardId}/decision`, {
      status: "rejected",
      reject_reasons: ["spec"],
    });
    const decisions = await callOk<Decisions>("get_decisions", { repo });
    expect(decisions.batch_id).toBe(submitted.batch_id);
    expect(decisions.summary.rejected).toBe(1);
  });

  it("不正な判定を拒否する", async () => {
    const submitted = await submit("owner/invalid-decision", sampleCards.slice(0, 1));
    const path = `/api/cards/${submitted.cards[0]?.card_id}/decision`;
    expect((await http("POST", path, { status: "pending" })).status).toBe(400);
    expect(
      (await http("POST", path, { status: "rejected", reject_reasons: ["unknown"] })).status,
    ).toBe(400);
    expect((await http("POST", path)).status).toBe(400);
  });

  it("存在しないカードやバッチは 404 を返す", async () => {
    expect((await http("POST", "/api/cards/nope/decision", { status: "approved" })).status).toBe(
      404,
    );
    expect((await http("POST", "/api/cards/nope/undo")).status).toBe(404);
    expect((await http("GET", "/api/batches/nope")).status).toBe(404);
    expect((await http("GET", "/api/batches/nope/export")).status).toBe(404);
    expect((await http("PUT", "/api/batches/nope/note", { general_note: "x" })).status).toBe(404);
  });
});

describe("入力検証（submit_cards）", () => {
  async function expectRejected(cards: unknown[], pattern: RegExp) {
    const result = await callTool("submit_cards", { repo: "owner/invalid", title: "t", cards });
    expect(result.isError).toBe(true);
    expect(result.content[0]?.text).toMatch(pattern);
  }

  it("カードが0件なら拒否する", async () => {
    await expectRejected([], /1件以上/);
  });

  it("カードが50件を超えたら拒否する", async () => {
    const cards = Array.from({ length: 51 }, (_, i) => ({
      title: `カード${i}`,
      question: "よいか",
      kind: "text",
      body: "本文",
    }));
    await expectRejected(cards, /50 件まで/);
  });

  it("body が200KBを超えたら拒否する", async () => {
    await expectRejected(
      [{ title: "t", question: "q", kind: "text", body: "あ".repeat(70_000) }],
      /200KB 以内/,
    );
  });

  it("kind と中身が合わなければ拒否する", async () => {
    await expectRejected([{ title: "t", question: "q", kind: "html" }], /body が必要/);
    await expectRejected(
      [{ title: "t", question: "q", kind: "html", body: "ただの文章" }],
      /HTML にしてください/,
    );
    await expectRejected(
      [{ title: "t", question: "q", kind: "image", body: "<p>x</p>" }],
      /body は付けられません/,
    );
  });

  it("拒否したときは何も保存しない", async () => {
    const repo = "owner/atomic";
    const result = await callTool("submit_cards", {
      repo,
      title: "t",
      cards: [sampleCards[0], { title: "t", question: "q", kind: "html" }],
    });
    expect(result.isError).toBe(true);
    const list = await callOk<{ batches: unknown[] }>("list_batches", { repo });
    expect(list.batches).toEqual([]);
  });

  it("get_decisions は batch_id か repo が必要", async () => {
    const result = await callTool("get_decisions", {});
    expect(result.isError).toBe(true);
  });
});

describe("HTMLカードのフレーム", () => {
  it("本文を CSP つきで返す", async () => {
    const submitted = await submit("owner/frame");
    const res = await http("GET", `/api/cards/${submitted.cards[0]?.card_id}/frame`);
    expect(res.status).toBe(200);
    // 本文の後ろに、高さを親ページへ伝えるスクリプトだけが足される。
    const text = await res.text();
    const body = sampleCards[0]?.body ?? "";
    expect(text.startsWith(body)).toBe(true);
    expect(text.slice(body.length)).toBe(FRAME_HEIGHT_SCRIPT);
    expect(FRAME_HEIGHT_SCRIPT).toContain(FRAME_HEIGHT_MESSAGE);
    expect(res.headers.get("content-type")).toContain("text/html");
    const csp = res.headers.get("content-security-policy") ?? "";
    expect(csp).toContain("default-src 'none'");
    expect(csp).toContain("connect-src 'none'");
    expect(csp).toContain("sandbox allow-scripts");
    expect(csp).not.toContain("allow-same-origin");
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
  });

  it("HTML以外のカードでは 404 を返す", async () => {
    const submitted = await submit("owner/frame-text");
    const res = await http("GET", `/api/cards/${submitted.cards[1]?.card_id}/frame`);
    expect(res.status).toBe(404);
  });
});

describe("画像カード", () => {
  // 1x1 の PNG
  const PNG =
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";
  const imageCard = { title: "一覧のスクリーンショット", question: "余白は自然か", kind: "image" };

  async function submitImageCard(repo: string): Promise<{ batchId: string; cardId: string }> {
    const submitted = await submit(repo, [imageCard, sampleCards[1]]);
    return { batchId: submitted.batch_id, cardId: submitted.cards[0]?.card_id ?? "" };
  }

  const addImage = (cardId: string, slot: string, extra: Record<string, unknown> = {}) =>
    callTool("add_card_image", {
      card_id: cardId,
      slot,
      image_base64: PNG,
      mime: "image/png",
      ...extra,
    });

  it("MCP で送った画像を API で取得でき、before / after を持てる", async () => {
    const { batchId, cardId } = await submitImageCard("owner/image");

    const after = JSON.parse((await addImage(cardId, "after")).content[0]?.text ?? "");
    expect(after as AddCardImageResult).toMatchObject({
      card_id: cardId,
      slot: "after",
      has_after: true,
      has_before: false,
    });
    const before = JSON.parse((await addImage(cardId, "before")).content[0]?.text ?? "");
    expect(before as AddCardImageResult).toMatchObject({ has_after: true, has_before: true });

    const detail = (await (await http("GET", `/api/batches/${batchId}`)).json()) as BatchDetail;
    const card = detail.cards[0];
    expect(card?.image_key).toMatch(new RegExp(`^${cardId}-after-.+\\.png$`));
    expect(card?.before_image_key).toMatch(new RegExp(`^${cardId}-before-.+\\.png$`));

    const res = await http("GET", `/api/images/${card?.image_key}`);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("image/png");
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    expect(res.headers.get("cache-control")).toContain("private");
    const bytes = new Uint8Array(await res.arrayBuffer());
    expect([...bytes.slice(0, 4)]).toEqual([0x89, 0x50, 0x4e, 0x47]);
  });

  it("同じ slot に送り直すと置き換え、古い画像を消す", async () => {
    const { batchId, cardId } = await submitImageCard("owner/image-replace");
    await addImage(cardId, "after");
    const first = ((await (await http("GET", `/api/batches/${batchId}`)).json()) as BatchDetail)
      .cards[0]?.image_key;
    await addImage(cardId, "after");
    const second = ((await (await http("GET", `/api/batches/${batchId}`)).json()) as BatchDetail)
      .cards[0]?.image_key;
    expect(second).not.toBe(first);
    const old = await http("GET", `/api/images/${first}`);
    expect(old.status).toBe(404);
    await old.arrayBuffer();
    const current = await http("GET", `/api/images/${second}`);
    expect(current.status).toBe(200);
    await current.arrayBuffer();
  });

  it("data: URL の形で渡されても受け付ける", async () => {
    const { cardId } = await submitImageCard("owner/image-dataurl");
    const result = await addImage(cardId, "after", {
      image_base64: `data:image/png;base64,${PNG}`,
    });
    expect(result.isError, result.content[0]?.text).toBeFalsy();
  });

  it("受け付けない画像を弾く", async () => {
    const submitted = await submit("owner/image-invalid", [imageCard, sampleCards[1]]);
    const imageId = submitted.cards[0]?.card_id ?? "";
    const textId = submitted.cards[1]?.card_id ?? "";

    // image 以外のカード
    expect((await addImage(textId, "after")).isError).toBe(true);
    // 存在しないカード
    expect((await addImage("01ARZ3NDEKTSV4RRFFQ69G5FAV", "after")).isError).toBe(true);
    // mime と中身の不一致
    expect((await addImage(imageId, "after", { mime: "image/jpeg" })).isError).toBe(true);
    // 画像ではない中身
    expect((await addImage(imageId, "after", { image_base64: btoa("<svg></svg>") })).isError).toBe(
      true,
    );
    // base64 ではない
    expect((await addImage(imageId, "after", { image_base64: "これは画像ではない" })).isError).toBe(
      true,
    );
    // 受け付けない形式
    expect((await addImage(imageId, "after", { mime: "image/svg+xml" })).isError).toBe(true);
    // 知らない slot
    expect((await addImage(imageId, "middle")).isError).toBe(true);
    // 大きすぎる（PNG の署名のあとを埋めて上限を超えさせる）
    const big = new Uint8Array(LIMITS.maxImageBytes + 1);
    big.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    let binary = "";
    for (const byte of big) binary += String.fromCharCode(byte);
    const tooBig = await addImage(imageId, "after", { image_base64: btoa(binary) });
    expect(tooBig.isError).toBe(true);
    expect(tooBig.content[0]?.text).toContain("KB 以内");
  });

  it("キーの形が正しくない画像の取得は 404 にする", async () => {
    for (const key of ["nothing.png", "..%2F..%2Fsecret", "a-after-b.svg"]) {
      const res = await http("GET", `/api/images/${key}`);
      expect(res.status).toBe(404);
      await res.arrayBuffer();
    }
  });
});

describe("保持期間", () => {
  const PNG =
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";
  const DAY = 24 * 60 * 60 * 1000;
  const env = makeEnv();

  async function completedBatchWithImage(repo: string) {
    const submitted = await submit(repo, [
      { title: "スクリーンショット", question: "これでよいか", kind: "image" },
    ]);
    const cardId = submitted.cards[0]?.card_id ?? "";
    await callOk("add_card_image", {
      card_id: cardId,
      slot: "after",
      image_base64: PNG,
      mime: "image/png",
    });
    await (await http("POST", `/api/cards/${cardId}/decision`, { status: "approved" })).json();
    const detail = (await (
      await http("GET", `/api/batches/${submitted.batch_id}`)
    ).json()) as BatchDetail;
    return { batchId: submitted.batch_id, imageKey: detail.cards[0]?.image_key ?? "" };
  }

  it("完了から保持期間を過ぎたバッチを、カードと画像ごと削除する", async () => {
    const expired = await completedBatchWithImage("owner/retention-expired");
    const open = await submit("owner/retention-open", sampleCards.slice(0, 1));

    // 29日後の時点では残る。
    expect(await purgeExpired(env.DB, env.IMAGES, 30, Date.now() + 29 * DAY)).toEqual({
      batches: 0,
      images: 0,
    });
    expect((await http("GET", `/api/batches/${expired.batchId}`)).status).toBe(200);

    // 31日後の時点では、完了したバッチだけが消える。
    const result = await purgeExpired(env.DB, env.IMAGES, 30, Date.now() + 31 * DAY);
    expect(result.batches).toBeGreaterThanOrEqual(1);
    expect(result.images).toBeGreaterThanOrEqual(1);

    const gone = await http("GET", `/api/batches/${expired.batchId}`);
    expect(gone.status).toBe(404);
    await gone.arrayBuffer();
    expect(await env.IMAGES.head(expired.imageKey)).toBeNull();
    const cards = await env.DB.prepare("SELECT COUNT(*) AS n FROM cards WHERE batch_id = ?")
      .bind(expired.batchId)
      .first<{ n: number }>();
    expect(cards?.n).toBe(0);

    // 未判定のカードが残るバッチは、古くても消さない。
    expect(
      (await purgeExpired(env.DB, env.IMAGES, 30, Date.now() + 365 * DAY)).batches,
    ).toBeGreaterThanOrEqual(0);
    const kept = await http("GET", `/api/batches/${open.batch_id}`);
    expect(kept.status).toBe(200);
    await kept.arrayBuffer();
  });

  it("日数の設定が正しくなければ既定の30日にする", () => {
    expect(retentionDays("14")).toBe(14);
    for (const value of [undefined, "", "0", "-5", "1.5", "abc"]) {
      expect(retentionDays(value)).toBe(30);
    }
  });
});
