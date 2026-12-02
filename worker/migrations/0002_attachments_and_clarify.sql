-- 1. cards に「説明し直し（clarify）」の状態と、書き直しの履歴（revision）を足す。
--    CHECK 制約は ALTER TABLE で変えられないため、テーブルを作り直す。
--    card_images（cards を参照する）より先に作り直し、作り直しの間は cards を参照するテーブルがないようにする。
-- 2. どの kind のカードにも画像を添付できるよう、card_images を作る。

PRAGMA defer_foreign_keys = true;

CREATE TABLE cards_new (
  id                TEXT PRIMARY KEY,       -- ULID
  batch_id          TEXT NOT NULL REFERENCES batches (id) ON DELETE CASCADE,
  seq               INTEGER NOT NULL,       -- バッチ内の表示順（1始まり）
  title             TEXT NOT NULL,
  question          TEXT NOT NULL,
  kind              TEXT NOT NULL CHECK (kind IN ('html', 'image', 'text')),
  body              TEXT,                   -- html は自己完結HTML、text と image は Markdown
  image_key         TEXT,                   -- R2 のキー（after）
  before_image_key  TEXT,                   -- R2 のキー（before）
  context           TEXT,                   -- JSON
  status            TEXT NOT NULL DEFAULT 'pending'
                    CHECK (status IN ('pending', 'approved', 'rejected', 'skipped', 'clarify')),
  reject_reasons    TEXT,                   -- JSON 配列
  clarify_reasons   TEXT,                   -- JSON 配列
  note              TEXT,
  decided_at        TEXT,
  revision          INTEGER NOT NULL DEFAULT 1, -- update_card で書き直すたびに増える
  revision_note     TEXT,                   -- 書き直しで何を分かりやすくしたか
  revised_at        TEXT,                   -- ISO 8601
  UNIQUE (batch_id, seq)
);

INSERT INTO cards_new (
  id, batch_id, seq, title, question, kind, body, image_key, before_image_key, context,
  status, reject_reasons, note, decided_at
)
SELECT
  id, batch_id, seq, title, question, kind, body, image_key, before_image_key, context,
  status, reject_reasons, note, decided_at
FROM cards;

DROP TABLE cards;
ALTER TABLE cards_new RENAME TO cards;

CREATE TABLE card_images (
  id         TEXT PRIMARY KEY,              -- ULID
  card_id    TEXT NOT NULL REFERENCES cards (id) ON DELETE CASCADE,
  seq        INTEGER NOT NULL,              -- カード内の表示順（1始まり）
  image_key  TEXT NOT NULL,                 -- R2 のキー（attachment）
  caption    TEXT,
  created_at TEXT NOT NULL,                 -- ISO 8601
  UNIQUE (card_id, seq)
);

CREATE INDEX idx_card_images_card ON card_images (card_id, seq);
