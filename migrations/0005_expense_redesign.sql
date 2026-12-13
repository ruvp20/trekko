-- Additive migration for Splitwise-inspired enhancements, HMAC session security,
-- comments, disputes, version history, per-user notification read states,
-- category budgets, saved split presets, and settlement status transitions.

CREATE TABLE IF NOT EXISTS app_config (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS expense_comments (
  id TEXT PRIMARY KEY,
  trip_id TEXT NOT NULL,
  expense_id TEXT NOT NULL,
  author_id TEXT NOT NULL,
  author_name TEXT NOT NULL,
  text TEXT NOT NULL,
  created_at TEXT NOT NULL,
  edited_at TEXT,
  deleted_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_exp_comments ON expense_comments (trip_id, expense_id, created_at ASC);

CREATE TABLE IF NOT EXISTS expense_disputes (
  id TEXT PRIMARY KEY,
  trip_id TEXT NOT NULL,
  expense_id TEXT NOT NULL,
  raised_by_id TEXT NOT NULL,
  raised_by_name TEXT NOT NULL,
  reason TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'open',
  created_at TEXT NOT NULL,
  resolved_by_id TEXT,
  resolved_by_name TEXT,
  resolved_at TEXT,
  resolution_note TEXT
);
CREATE INDEX IF NOT EXISTS idx_exp_disputes ON expense_disputes (trip_id, expense_id, created_at DESC);

CREATE TABLE IF NOT EXISTS expense_versions (
  id TEXT PRIMARY KEY,
  trip_id TEXT NOT NULL,
  expense_id TEXT NOT NULL,
  version INTEGER NOT NULL,
  edited_by_id TEXT NOT NULL,
  edited_by_name TEXT NOT NULL,
  edited_at TEXT NOT NULL,
  summary TEXT NOT NULL,
  previous_amount_minor INTEGER,
  previous_split_method TEXT
);
CREATE INDEX IF NOT EXISTS idx_exp_versions ON expense_versions (trip_id, expense_id, version DESC);

CREATE TABLE IF NOT EXISTS category_budgets (
  trip_id TEXT NOT NULL,
  category_id TEXT NOT NULL,
  budget_inr INTEGER NOT NULL,
  updated_by TEXT,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (trip_id, category_id)
);

CREATE TABLE IF NOT EXISTS notification_reads (
  notification_id TEXT NOT NULL,
  trip_id TEXT NOT NULL,
  reader_id TEXT NOT NULL,
  read_at TEXT NOT NULL,
  PRIMARY KEY (notification_id, reader_id)
);
CREATE INDEX IF NOT EXISTS idx_notif_reads_trip ON notification_reads (trip_id, reader_id);

CREATE TABLE IF NOT EXISTS saved_split_presets (
  id TEXT PRIMARY KEY,
  trip_id TEXT NOT NULL,
  name TEXT NOT NULL,
  split_method TEXT NOT NULL,
  config_json TEXT NOT NULL,
  created_by TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_split_presets_trip ON saved_split_presets (trip_id);
