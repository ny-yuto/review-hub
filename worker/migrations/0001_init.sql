-- バッチ（1回のレビュー依頼）とカード（1論点）。判定はカードの列として持つ。

CREATE TABLE batches (
  id            TEXT PRIMARY KEY,           -- ULID
  repo          TEXT NOT NULL,              -- owner/repo またはリポジトリ名
  branch        TEXT,
  title         TEXT NOT NULL,
  summary       TEXT,
  status        TEXT NOT NULL DEFAULT 'open'
                CHECK (status IN ('open', 'completed', 'delivered')),
  general_note  TEXT,                       -- バッチ全体への指示
  created_at    TEXT NOT NULL,              -- ISO 8601
  completed_at  TEXT,
  delivered_at  TEXT
);

CREATE INDEX idx_batches_repo_created ON batches (repo, created_at DESC);
CREATE INDEX idx_batches_status_created ON batches (status, created_at DESC);

CREATE TABLE cards (
  id                TEXT PRIMARY KEY,       -- ULID
  batch_id          TEXT NOT NULL REFERENCES batches (id) ON DELETE CASCADE,
  seq               INTEGER NOT NULL,       -- バッチ内の表示順（1始まり）
  title             TEXT NOT NULL,
  question          TEXT NOT NULL,
  kind              TEXT NOT NULL CHECK (kind IN ('html', 'image', 'text')),
  body              TEXT,                   -- html は自己完結HTML、text は Markdown
  image_key         TEXT,                   -- R2 のキー（after）
  before_image_key  TEXT,                   -- R2 のキー（before）
  context           TEXT,                   -- JSON
  status            TEXT NOT NULL DEFAULT 'pending'
                    CHECK (status IN ('pending', 'approved', 'rejected', 'skipped')),
  reject_reasons    TEXT,                   -- JSON 配列
  note              TEXT,
  decided_at        TEXT,
  UNIQUE (batch_id, seq)
);
