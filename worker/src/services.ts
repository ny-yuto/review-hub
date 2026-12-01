import { monotonicFactory } from "ulid";
import {
  type AddCardImageInput,
  type AddCardImageResult,
  type BatchDetail,
  type BatchStatus,
  type BatchSummary,
  type Card,
  type CardCounts,
  type CardKind,
  type CardStatus,
  type DecisionInput,
  type Decisions,
  type GetDecisionsInput,
  IMAGE_KEY_PATTERN,
  IMAGE_TYPES,
  type ImageMime,
  LIMITS,
  type ListBatchesInput,
  type SubmitCardsInput,
  type SubmitCardsResult,
} from "../../shared/src";

/**
 * サービス層。MCP ツールと HTTP API の両方がここを呼ぶ。
 * 入力は呼び出し側で zod により検証済みであることを前提にする。
 */

export class NotFoundError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "NotFoundError";
  }
}

const ulid = monotonicFactory();
const now = () => new Date().toISOString();

// ---- 行の型と変換 -------------------------------------------------------

interface BatchRow {
  id: string;
  repo: string;
  branch: string | null;
  title: string;
  summary: string | null;
  status: BatchStatus;
  general_note: string | null;
  created_at: string;
  completed_at: string | null;
  delivered_at: string | null;
  pending: number;
  approved: number;
  rejected: number;
  skipped: number;
}

interface CardRow {
  id: string;
  batch_id: string;
  seq: number;
  title: string;
  question: string;
  kind: CardKind;
  body: string | null;
  image_key: string | null;
  before_image_key: string | null;
  context: string | null;
  status: CardStatus;
  reject_reasons: string | null;
  note: string | null;
  decided_at: string | null;
}

const BATCH_SELECT = `
  SELECT b.*,
    (SELECT COUNT(*) FROM cards c WHERE c.batch_id = b.id AND c.status = 'pending')  AS pending,
    (SELECT COUNT(*) FROM cards c WHERE c.batch_id = b.id AND c.status = 'approved') AS approved,
    (SELECT COUNT(*) FROM cards c WHERE c.batch_id = b.id AND c.status = 'rejected') AS rejected,
    (SELECT COUNT(*) FROM cards c WHERE c.batch_id = b.id AND c.status = 'skipped')  AS skipped
  FROM batches b`;

function toBatchSummary(row: BatchRow): BatchSummary {
  const counts: CardCounts = {
    pending: row.pending,
    approved: row.approved,
    rejected: row.rejected,
    skipped: row.skipped,
  };
  return {
    id: row.id,
    repo: row.repo,
    branch: row.branch,
    title: row.title,
    summary: row.summary,
    status: row.status,
    general_note: row.general_note,
    created_at: row.created_at,
    completed_at: row.completed_at,
    delivered_at: row.delivered_at,
    card_count: counts.pending + counts.approved + counts.rejected + counts.skipped,
    counts,
  };
}

function parseJson<T>(value: string | null): T | null {
  if (value === null) return null;
  try {
    return JSON.parse(value) as T;
  } catch {
    return null;
  }
}

function toCard(row: CardRow): Card {
  return {
    ...row,
    context: parseJson<Record<string, unknown>>(row.context),
    reject_reasons: parseJson<string[]>(row.reject_reasons),
  };
}

// ---- 投稿 ---------------------------------------------------------------

export async function submitCards(
  db: D1Database,
  input: SubmitCardsInput,
  origin: string,
): Promise<SubmitCardsResult> {
  const batchId = ulid();
  const createdAt = now();

  const insertBatch = db
    .prepare(
      `INSERT INTO batches (id, repo, branch, title, summary, status, created_at)
       VALUES (?, ?, ?, ?, ?, 'open', ?)`,
    )
    .bind(batchId, input.repo, input.branch ?? null, input.title, input.summary || null, createdAt);

  const insertCard = db.prepare(
    `INSERT INTO cards (id, batch_id, seq, title, question, kind, body, context, status)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending')`,
  );

  const cards = input.cards.map((card, index) => ({
    card_id: ulid(),
    seq: index + 1,
    title: card.title,
    input: card,
  }));

  // batch() は1つのトランザクションとして実行される。途中で失敗すれば何も残らない。
  await db.batch([
    insertBatch,
    ...cards.map((card) =>
      insertCard.bind(
        card.card_id,
        batchId,
        card.seq,
        card.input.title,
        card.input.question,
        card.input.kind,
        card.input.kind === "image" ? null : (card.input.body ?? null),
        card.input.context ? JSON.stringify(card.input.context) : null,
      ),
    ),
  ]);

  return {
    batch_id: batchId,
    review_url: `${origin}/batches/${batchId}`,
    card_count: cards.length,
    cards: cards.map(({ card_id, seq, title }) => ({ card_id, seq, title })),
  };
}

// ---- 参照 ---------------------------------------------------------------

export async function listBatches(
  db: D1Database,
  input: ListBatchesInput = {},
): Promise<BatchSummary[]> {
  const where: string[] = [];
  const params: unknown[] = [];
  if (input.repo) {
    where.push("b.repo = ?");
    params.push(input.repo);
  }
  if (input.status) {
    where.push("b.status = ?");
    params.push(input.status);
  }
  const sql = `${BATCH_SELECT}
    ${where.length > 0 ? `WHERE ${where.join(" AND ")}` : ""}
    ORDER BY (pending > 0) DESC, b.created_at DESC, b.id DESC
    LIMIT ?`;
  const { results } = await db
    .prepare(sql)
    .bind(...params, input.limit ?? 50)
    .all<BatchRow>();
  return results.map(toBatchSummary);
}

async function findBatch(db: D1Database, batchId: string): Promise<BatchSummary | null> {
  const row = await db.prepare(`${BATCH_SELECT} WHERE b.id = ?`).bind(batchId).first<BatchRow>();
  return row ? toBatchSummary(row) : null;
}

async function requireBatch(db: D1Database, batchId: string): Promise<BatchSummary> {
  const batch = await findBatch(db, batchId);
  if (!batch) throw new NotFoundError(`バッチが見つかりません: ${batchId}`);
  return batch;
}

async function listCards(db: D1Database, batchId: string): Promise<Card[]> {
  const { results } = await db
    .prepare("SELECT * FROM cards WHERE batch_id = ? ORDER BY seq")
    .bind(batchId)
    .all<CardRow>();
  return results.map(toCard);
}

export async function getBatch(db: D1Database, batchId: string): Promise<BatchDetail> {
  const batch = await requireBatch(db, batchId);
  return { ...batch, cards: await listCards(db, batchId) };
}

export async function getCard(db: D1Database, cardId: string): Promise<Card> {
  const row = await db.prepare("SELECT * FROM cards WHERE id = ?").bind(cardId).first<CardRow>();
  if (!row) throw new NotFoundError(`カードが見つかりません: ${cardId}`);
  return toCard(row);
}

// ---- 画像 ---------------------------------------------------------------

/** 入力として受け付けられない場合のエラー。MCP ではツールのエラー、HTTP では 400 にする。 */
export class InvalidInputError extends Error {}

function decodeBase64(value: string): Uint8Array {
  // data: URL のまま渡された場合は、先頭の「data:image/png;base64,」を取り除く。
  const cleaned = value.replace(/^data:[^,]*,/, "").replace(/\s+/g, "");
  let binary: string;
  try {
    binary = atob(cleaned);
  } catch {
    throw new InvalidInputError("image_base64 を base64 として読み取れません");
  }
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

const startsWith = (bytes: Uint8Array, signature: number[], offset = 0): boolean =>
  signature.every((byte, index) => bytes[offset + index] === byte);

/** 先頭のバイト列から画像の形式を判定する。申告された mime をそのまま信用しない。 */
function sniffImageType(bytes: Uint8Array): ImageMime | null {
  if (startsWith(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return "image/png";
  if (startsWith(bytes, [0xff, 0xd8, 0xff])) return "image/jpeg";
  if (startsWith(bytes, [0x47, 0x49, 0x46, 0x38])) return "image/gif";
  if (
    startsWith(bytes, [0x52, 0x49, 0x46, 0x46]) &&
    startsWith(bytes, [0x57, 0x45, 0x42, 0x50], 8)
  ) {
    return "image/webp";
  }
  return null;
}

/** 画像を R2 に保存してカードに紐づける。同じ slot に送り直すと置き換える。 */
export async function addCardImage(
  db: D1Database,
  bucket: R2Bucket,
  input: AddCardImageInput,
): Promise<AddCardImageResult> {
  const card = await getCard(db, input.card_id);
  if (card.kind !== "image") {
    throw new InvalidInputError(
      `画像を付けられるのは kind が image のカードだけです（このカードは ${card.kind}）`,
    );
  }

  const bytes = decodeBase64(input.image_base64);
  if (bytes.length === 0) throw new InvalidInputError("画像が空です");
  if (bytes.length > LIMITS.maxImageBytes) {
    throw new InvalidInputError(
      `画像は ${LIMITS.maxImageBytes / 1024}KB 以内にしてください（受け取ったのは ${Math.ceil(bytes.length / 1024)}KB）。WebP にする、長辺を縮めるなどして小さくしてください`,
    );
  }
  const actual = sniffImageType(bytes);
  if (actual === null) {
    throw new InvalidInputError("PNG、JPEG、WebP、GIF のいずれかの画像を送ってください");
  }
  if (actual !== input.mime) {
    throw new InvalidInputError(`mime は ${input.mime} ですが、画像の中身は ${actual} です`);
  }

  const column = input.slot === "after" ? "image_key" : "before_image_key";
  const previous = input.slot === "after" ? card.image_key : card.before_image_key;
  const key = `${card.id}-${input.slot}-${ulid()}.${IMAGE_TYPES[actual]}`;

  await bucket.put(key, bytes, { httpMetadata: { contentType: actual } });
  await db.prepare(`UPDATE cards SET ${column} = ? WHERE id = ?`).bind(key, card.id).run();
  if (previous) await bucket.delete(previous);

  return {
    card_id: card.id,
    slot: input.slot,
    bytes: bytes.length,
    has_after: input.slot === "after" || card.image_key !== null,
    has_before: input.slot === "before" || card.before_image_key !== null,
  };
}

/** 画像を取り出す。キーの形が正しくない場合と、存在しない場合は NotFoundError。 */
export async function getImage(bucket: R2Bucket, key: string): Promise<R2ObjectBody> {
  const object = IMAGE_KEY_PATTERN.test(key) ? await bucket.get(key) : null;
  if (!object) throw new NotFoundError("画像が見つかりません");
  return object;
}

// ---- 判定 ---------------------------------------------------------------

/**
 * カードの状態からバッチの状態を計算し直す。
 * 未判定が残っていれば open、なければ completed。
 * エージェントが取得した後（delivered）に判定が変わった場合も open / completed に戻し、
 * 変更後の判定が次の get_decisions で取得されるようにする。
 */
async function refreshBatchStatus(db: D1Database, batchId: string): Promise<void> {
  const timestamp = now();
  await db
    .prepare(
      `UPDATE batches SET
         status = CASE WHEN EXISTS (SELECT 1 FROM cards WHERE batch_id = ?1 AND status = 'pending')
                       THEN 'open' ELSE 'completed' END,
         completed_at = CASE WHEN EXISTS (SELECT 1 FROM cards WHERE batch_id = ?1 AND status = 'pending')
                             THEN NULL ELSE COALESCE(completed_at, ?2) END,
         delivered_at = NULL
       WHERE id = ?1`,
    )
    .bind(batchId, timestamp)
    .run();
}

function sameReasons(a: string[] | null, b: string[] | null): boolean {
  return JSON.stringify([...(a ?? [])].sort()) === JSON.stringify([...(b ?? [])].sort());
}

/** 判定を保存する。同じ判定をもう一度送っても結果は変わらない（冪等）。 */
export async function decideCard(
  db: D1Database,
  cardId: string,
  input: DecisionInput,
): Promise<{ card: Card; batch: BatchSummary }> {
  const current = await getCard(db, cardId);

  const rejected = input.status === "rejected";
  const reasons = rejected ? [...new Set(input.reject_reasons ?? [])] : null;
  const note = rejected ? input.note?.trim() || null : null;

  const unchanged =
    current.status === input.status &&
    sameReasons(current.reject_reasons, reasons) &&
    current.note === note;

  if (!unchanged) {
    await db
      .prepare(
        "UPDATE cards SET status = ?, reject_reasons = ?, note = ?, decided_at = ? WHERE id = ?",
      )
      .bind(input.status, reasons ? JSON.stringify(reasons) : null, note, now(), cardId)
      .run();
    await refreshBatchStatus(db, current.batch_id);
  }

  return {
    card: unchanged ? current : await getCard(db, cardId),
    batch: await requireBatch(db, current.batch_id),
  };
}

/** 判定を取り消して未判定に戻す。 */
export async function undoCard(
  db: D1Database,
  cardId: string,
): Promise<{ card: Card; batch: BatchSummary }> {
  const current = await getCard(db, cardId);
  if (current.status !== "pending") {
    await db
      .prepare(
        "UPDATE cards SET status = 'pending', reject_reasons = NULL, note = NULL, decided_at = NULL WHERE id = ?",
      )
      .bind(cardId)
      .run();
    await refreshBatchStatus(db, current.batch_id);
  }
  return {
    card: await getCard(db, cardId),
    batch: await requireBatch(db, current.batch_id),
  };
}

export async function setGeneralNote(
  db: D1Database,
  batchId: string,
  generalNote: string,
): Promise<BatchSummary> {
  const batch = await requireBatch(db, batchId);
  const value = generalNote.trim() || null;
  if (batch.general_note !== value) {
    // メモが変わったら、取得済みのバッチも再取得の対象に戻す。
    await db
      .prepare(
        `UPDATE batches SET general_note = ?,
           status = CASE WHEN status = 'delivered' THEN 'completed' ELSE status END,
           delivered_at = NULL
         WHERE id = ?`,
      )
      .bind(value, batchId)
      .run();
  }
  return requireBatch(db, batchId);
}

// ---- エージェントに返す判定JSON -----------------------------------------

function buildDecisions(batch: BatchSummary, cards: Card[]): Decisions {
  const brief = (card: Card) => ({ card_id: card.id, title: card.title });
  return {
    batch_id: batch.id,
    repo: batch.repo,
    branch: batch.branch,
    title: batch.title,
    status: batch.status,
    summary: batch.counts,
    rejected: cards
      .filter((card) => card.status === "rejected")
      .map((card) => ({
        card_id: card.id,
        title: card.title,
        question: card.question,
        reasons: card.reject_reasons ?? [],
        note: card.note,
        context: card.context,
      })),
    skipped: cards.filter((card) => card.status === "skipped").map(brief),
    approved: cards.filter((card) => card.status === "approved").map(brief),
    pending: cards.filter((card) => card.status === "pending").map(brief),
    general_note: batch.general_note,
  };
}

/** 判定JSONを返す。状態は変えない（スマホUIのコピーや手動の受け渡し用）。 */
export async function exportDecisions(db: D1Database, batchId: string): Promise<Decisions> {
  const batch = await requireBatch(db, batchId);
  return buildDecisions(batch, await listCards(db, batchId));
}

/**
 * エージェント向けに判定JSONを返す。
 *
 * - batch_id があればそのバッチ。なければ、その repo の未取得バッチのうち最新。
 * - 未判定のカードが残っていても返す（summary.pending と pending で分かる）。
 * - mark_delivered が true（既定）で、かつ全カードが判定済みのときだけ delivered にする。
 *   判定の途中で delivered にすると、残りの判定が「未取得の最新」から漏れてしまうため。
 */
export async function getDecisions(
  db: D1Database,
  input: GetDecisionsInput,
): Promise<Decisions | null> {
  let batchId = input.batch_id;
  if (!batchId) {
    const row = await db
      .prepare(
        `SELECT id FROM batches WHERE repo = ? AND status != 'delivered'
         ORDER BY created_at DESC, id DESC LIMIT 1`,
      )
      .bind(input.repo)
      .first<{ id: string }>();
    if (!row) return null;
    batchId = row.id;
  }

  let batch = await requireBatch(db, batchId);
  const cards = await listCards(db, batchId);

  if ((input.mark_delivered ?? true) && batch.status === "completed") {
    await db
      .prepare("UPDATE batches SET status = 'delivered', delivered_at = ? WHERE id = ?")
      .bind(now(), batchId)
      .run();
    batch = await requireBatch(db, batchId);
  }

  return buildDecisions(batch, cards);
}

// ---- 保持期間 -----------------------------------------------------------

export const DEFAULT_RETENTION_DAYS = 30;

/** 設定値を日数として読む。正の整数でなければ既定値にする（誤設定で即座に全部消さないため）。 */
export function retentionDays(value: string | undefined): number {
  const days = Number(value);
  return Number.isInteger(days) && days >= 1 ? days : DEFAULT_RETENTION_DAYS;
}

/**
 * 全カードの判定が終わってから days 日を過ぎたバッチを、カードと画像ごと削除する。
 * 未判定のカードが残っているバッチ（completed_at がない）は対象にしない。
 */
export async function purgeExpired(
  db: D1Database,
  bucket: R2Bucket,
  days: number,
  nowMs: number = Date.now(),
): Promise<{ batches: number; images: number }> {
  const cutoff = new Date(nowMs - days * 24 * 60 * 60 * 1000).toISOString();
  let batches = 0;
  let images = 0;

  // 1回の実行で扱う件数を抑えるため、少しずつ処理する。
  for (;;) {
    const expired = await db
      .prepare(
        `SELECT id FROM batches
         WHERE completed_at IS NOT NULL AND completed_at < ?
         ORDER BY completed_at LIMIT 20`,
      )
      .bind(cutoff)
      .all<{ id: string }>();
    if (expired.results.length === 0) break;

    for (const { id } of expired.results) {
      const cards = await db
        .prepare("SELECT image_key, before_image_key FROM cards WHERE batch_id = ?")
        .bind(id)
        .all<{ image_key: string | null; before_image_key: string | null }>();
      const keys = cards.results
        .flatMap((card) => [card.image_key, card.before_image_key])
        .filter((key): key is string => key !== null);
      // 画像を先に消す。途中で失敗しても、バッチが残っていれば次回やり直せる。
      if (keys.length > 0) await bucket.delete(keys);
      await db.batch([
        db.prepare("DELETE FROM cards WHERE batch_id = ?").bind(id),
        db.prepare("DELETE FROM batches WHERE id = ?").bind(id),
      ]);
      batches += 1;
      images += keys.length;
    }
  }

  return { batches, images };
}
