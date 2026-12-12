-- Relational expense management, splitting, settlement, category, audit & notification tables
-- All monetary quantities use integer minor currency units (paise/cents/yen) to avoid floating-point drift.

CREATE TABLE IF NOT EXISTS trip_members (
  trip_id TEXT NOT NULL,
  member_id TEXT NOT NULL,
  username TEXT,
  display_name TEXT NOT NULL,
  initials TEXT NOT NULL,
  avatar TEXT,
  is_self INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'active',
  joined_at TEXT NOT NULL,
  left_at TEXT,
  PRIMARY KEY (trip_id, member_id)
);

CREATE TABLE IF NOT EXISTS expense_categories (
  id TEXT NOT NULL,
  trip_id TEXT NOT NULL,
  label TEXT NOT NULL,
  default_sub TEXT NOT NULL,
  icon_key TEXT NOT NULL,
  is_custom INTEGER NOT NULL DEFAULT 0,
  created_by TEXT,
  PRIMARY KEY (trip_id, id)
);

CREATE TABLE IF NOT EXISTS expenses (
  id TEXT PRIMARY KEY,
  trip_id TEXT NOT NULL,
  title TEXT NOT NULL,
  notes TEXT,
  location TEXT,
  linked_stop_id TEXT,
  category_id TEXT NOT NULL,
  sub_category TEXT NOT NULL,
  original_amount_minor INTEGER NOT NULL,
  original_currency TEXT NOT NULL,
  exchange_rate REAL NOT NULL DEFAULT 1,
  base_currency TEXT NOT NULL,
  base_amount_minor INTEGER NOT NULL,
  split_method TEXT NOT NULL,
  expense_at TEXT NOT NULL,
  day_number INTEGER NOT NULL DEFAULT 1,
  is_personal INTEGER NOT NULL DEFAULT 0,
  is_private INTEGER NOT NULL DEFAULT 0,
  is_reimbursement INTEGER NOT NULL DEFAULT 0,
  reimbursement_status TEXT,
  reimbursed_minor INTEGER NOT NULL DEFAULT 0,
  reimbursement_notes TEXT,
  receipt_name TEXT,
  receipt_mime TEXT,
  receipt_data_url TEXT,
  created_by_id TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  idempotency_key TEXT
);

CREATE INDEX IF NOT EXISTS idx_expenses_trip ON expenses (trip_id, expense_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS idx_expenses_idempotency ON expenses (trip_id, idempotency_key);

CREATE TABLE IF NOT EXISTS expense_payers (
  expense_id TEXT NOT NULL,
  member_id TEXT NOT NULL,
  paid_minor INTEGER NOT NULL,
  PRIMARY KEY (expense_id, member_id)
);

CREATE TABLE IF NOT EXISTS expense_shares (
  expense_id TEXT NOT NULL,
  member_id TEXT NOT NULL,
  share_minor INTEGER NOT NULL,
  percent_bps INTEGER,
  exact_minor INTEGER,
  weight_shares INTEGER,
  adjustment_minor INTEGER,
  included INTEGER NOT NULL DEFAULT 1,
  PRIMARY KEY (expense_id, member_id)
);

CREATE TABLE IF NOT EXISTS expense_items (
  id TEXT PRIMARY KEY,
  expense_id TEXT NOT NULL,
  name TEXT NOT NULL,
  quantity REAL NOT NULL DEFAULT 1,
  unit_price_minor INTEGER NOT NULL,
  discount_minor INTEGER NOT NULL DEFAULT 0,
  tax_minor INTEGER NOT NULL DEFAULT 0,
  tip_minor INTEGER NOT NULL DEFAULT 0,
  service_minor INTEGER NOT NULL DEFAULT 0,
  delivery_minor INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS expense_item_allocations (
  item_id TEXT NOT NULL,
  member_id TEXT NOT NULL,
  weight REAL NOT NULL DEFAULT 1,
  PRIMARY KEY (item_id, member_id)
);

CREATE TABLE IF NOT EXISTS settlements (
  id TEXT PRIMARY KEY,
  trip_id TEXT NOT NULL,
  from_member_id TEXT NOT NULL,
  to_member_id TEXT NOT NULL,
  amount_minor INTEGER NOT NULL,
  currency TEXT NOT NULL,
  exchange_rate REAL NOT NULL DEFAULT 1,
  base_amount_minor INTEGER NOT NULL,
  method TEXT NOT NULL,
  settled_at TEXT NOT NULL,
  reference_id TEXT,
  proof_data_url TEXT,
  upi_id TEXT,
  notes TEXT,
  status TEXT NOT NULL DEFAULT 'pending_confirmation',
  confirmed_by_id TEXT,
  confirmed_at TEXT,
  reimbursement_expense_id TEXT,
  idempotency_key TEXT NOT NULL,
  created_by_id TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_settlements_trip ON settlements (trip_id, settled_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS idx_settlements_idempotency ON settlements (trip_id, idempotency_key);

CREATE TABLE IF NOT EXISTS expense_audit_logs (
  id TEXT PRIMARY KEY,
  trip_id TEXT NOT NULL,
  expense_id TEXT,
  settlement_id TEXT,
  actor_id TEXT NOT NULL,
  actor_name TEXT NOT NULL,
  action TEXT NOT NULL,
  summary TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_audit_trip ON expense_audit_logs (trip_id, created_at DESC);

CREATE TABLE IF NOT EXISTS trip_notifications (
  id TEXT PRIMARY KEY,
  trip_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  recipient_ids TEXT NOT NULL,
  related_id TEXT,
  reminder_key TEXT,
  is_read INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_notif_trip ON trip_notifications (trip_id, created_at DESC);
