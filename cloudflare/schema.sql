-- SuperNote D1 Sync Schema
-- Apply locally:  npm run db:migrate:local
-- Apply remotely: npm run db:migrate:remote

CREATE TABLE IF NOT EXISTS workspace_meta (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL DEFAULT 'My workspace',
  board_order TEXT NOT NULL DEFAULT '[]',
  updated_at INTEGER NOT NULL DEFAULT 0,
  rev INTEGER NOT NULL DEFAULT 0
);

INSERT OR IGNORE INTO workspace_meta (id, name, board_order, updated_at, rev)
VALUES ('default', 'My workspace', '[]', 0, 0);

CREATE TABLE IF NOT EXISTS boards (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  color TEXT NOT NULL DEFAULT 'sky',
  doc_json TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  deleted INTEGER NOT NULL DEFAULT 0,
  rev INTEGER NOT NULL DEFAULT 1
);

CREATE INDEX IF NOT EXISTS idx_boards_rev ON boards(rev);
CREATE INDEX IF NOT EXISTS idx_boards_updated_at ON boards(updated_at);

CREATE TABLE IF NOT EXISTS asset_meta (
  name TEXT PRIMARY KEY,
  content_type TEXT NOT NULL,
  size INTEGER NOT NULL,
  chunk_count INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS asset_chunks (
  name TEXT NOT NULL,
  chunk_index INTEGER NOT NULL,
  data TEXT NOT NULL,
  PRIMARY KEY (name, chunk_index)
);

CREATE TABLE IF NOT EXISTS board_revisions (
  board_id TEXT NOT NULL,
  rev INTEGER NOT NULL,
  title TEXT NOT NULL,
  doc_json TEXT NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (board_id, rev)
);

