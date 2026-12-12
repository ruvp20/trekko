import {
  normalizeExpenseRecord,
  resolveTripRole,
} from "../../src/lib/expense-engine";
import type {
  CurrencyCode,
  Traveler,
  Trip,
  TripExpense,
  TripRole,
} from "../../src/types/trip";

export interface D1PreparedStatement {
  bind(...values: unknown[]): D1PreparedStatement;
  first<T = Record<string, unknown>>(column?: string): Promise<T | null>;
  all<T = Record<string, unknown>>(): Promise<{ results: T[]; success: boolean }>;
  run(): Promise<{ success: boolean; meta?: { changes?: number } }>;
}

export interface D1Database {
  prepare(query: string): D1PreparedStatement;
  batch?<T = unknown>(statements: D1PreparedStatement[]): Promise<{ results?: T[]; success: boolean }[]>;
}

export interface Env {
  DB: D1Database;
  TREKKO_DB_NAME?: string;
  TREKKO_APP_ENV?: string;
  VITE_TREKKO_CLOUD_DB?: string;
}

export interface PagesContext<P = Record<string, string>> {
  request: Request;
  env: Env;
  params: P;
}

export type StoredMember = Traveler;
export type StoredTrip = Trip;

const ALPHA_CHARS = "ABCDEFGHJKLMNPQRSTUVWXYZ";
const NUM_CHARS = "23456789";

let schemaReady = false;

const SCHEMA_STATEMENTS = [
  "CREATE TABLE IF NOT EXISTS trips (id TEXT PRIMARY KEY, join_code TEXT NOT NULL UNIQUE, name TEXT NOT NULL, destination TEXT NOT NULL, owner_username TEXT, data TEXT NOT NULL, updated_at TEXT NOT NULL)",
  "CREATE INDEX IF NOT EXISTS idx_trips_join_code ON trips (join_code)",
  "CREATE INDEX IF NOT EXISTS idx_trips_owner ON trips (owner_username)",
  "CREATE TABLE IF NOT EXISTS users (username TEXT PRIMARY KEY, display_name TEXT NOT NULL, salt TEXT NOT NULL, password_hash TEXT NOT NULL, created_at TEXT NOT NULL)",
  "CREATE TABLE IF NOT EXISTS trip_members (trip_id TEXT NOT NULL, member_id TEXT NOT NULL, username TEXT, display_name TEXT NOT NULL, initials TEXT NOT NULL, avatar TEXT, is_self INTEGER NOT NULL DEFAULT 0, status TEXT NOT NULL DEFAULT 'active', joined_at TEXT NOT NULL, left_at TEXT, PRIMARY KEY (trip_id, member_id))",
  "CREATE INDEX IF NOT EXISTS idx_trip_members_username ON trip_members (username)",
  "CREATE TABLE IF NOT EXISTS expense_categories (id TEXT NOT NULL, trip_id TEXT NOT NULL, label TEXT NOT NULL, default_sub TEXT NOT NULL, icon_key TEXT NOT NULL, is_custom INTEGER NOT NULL DEFAULT 0, created_by TEXT, PRIMARY KEY (trip_id, id))",
  "CREATE TABLE IF NOT EXISTS expenses (id TEXT PRIMARY KEY, trip_id TEXT NOT NULL, title TEXT NOT NULL, notes TEXT, location TEXT, linked_stop_id TEXT, category_id TEXT NOT NULL, sub_category TEXT NOT NULL, original_amount_minor INTEGER NOT NULL, original_currency TEXT NOT NULL, exchange_rate REAL NOT NULL DEFAULT 1, base_currency TEXT NOT NULL, base_amount_minor INTEGER NOT NULL, split_method TEXT NOT NULL, expense_at TEXT NOT NULL, day_number INTEGER NOT NULL DEFAULT 1, is_personal INTEGER NOT NULL DEFAULT 0, is_private INTEGER NOT NULL DEFAULT 0, is_reimbursement INTEGER NOT NULL DEFAULT 0, reimbursement_status TEXT, reimbursed_minor INTEGER NOT NULL DEFAULT 0, reimbursement_notes TEXT, receipt_name TEXT, receipt_mime TEXT, receipt_data_url TEXT, created_by_id TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, version INTEGER NOT NULL DEFAULT 1, idempotency_key TEXT)",
  "CREATE INDEX IF NOT EXISTS idx_expenses_trip ON expenses (trip_id, expense_at DESC)",
  "CREATE UNIQUE INDEX IF NOT EXISTS idx_expenses_idempotency ON expenses (trip_id, idempotency_key)",
  "CREATE TABLE IF NOT EXISTS expense_payers (expense_id TEXT NOT NULL, member_id TEXT NOT NULL, paid_minor INTEGER NOT NULL, PRIMARY KEY (expense_id, member_id))",
  "CREATE TABLE IF NOT EXISTS expense_shares (expense_id TEXT NOT NULL, member_id TEXT NOT NULL, share_minor INTEGER NOT NULL, percent_bps INTEGER, exact_minor INTEGER, weight_shares INTEGER, adjustment_minor INTEGER, included INTEGER NOT NULL DEFAULT 1, PRIMARY KEY (expense_id, member_id))",
  "CREATE TABLE IF NOT EXISTS expense_items (id TEXT PRIMARY KEY, expense_id TEXT NOT NULL, name TEXT NOT NULL, quantity REAL NOT NULL DEFAULT 1, unit_price_minor INTEGER NOT NULL, discount_minor INTEGER NOT NULL DEFAULT 0, tax_minor INTEGER NOT NULL DEFAULT 0, tip_minor INTEGER NOT NULL DEFAULT 0, service_minor INTEGER NOT NULL DEFAULT 0, delivery_minor INTEGER NOT NULL DEFAULT 0)",
  "CREATE TABLE IF NOT EXISTS expense_item_allocations (item_id TEXT NOT NULL, member_id TEXT NOT NULL, weight REAL NOT NULL DEFAULT 1, PRIMARY KEY (item_id, member_id))",
  "CREATE TABLE IF NOT EXISTS settlements (id TEXT PRIMARY KEY, trip_id TEXT NOT NULL, from_member_id TEXT NOT NULL, to_member_id TEXT NOT NULL, amount_minor INTEGER NOT NULL, currency TEXT NOT NULL, exchange_rate REAL NOT NULL DEFAULT 1, base_amount_minor INTEGER NOT NULL, method TEXT NOT NULL, settled_at TEXT NOT NULL, reference_id TEXT, proof_data_url TEXT, upi_id TEXT, notes TEXT, status TEXT NOT NULL DEFAULT 'pending_confirmation', confirmed_by_id TEXT, confirmed_at TEXT, reimbursement_expense_id TEXT, idempotency_key TEXT NOT NULL, created_by_id TEXT NOT NULL)",
  "CREATE INDEX IF NOT EXISTS idx_settlements_trip ON settlements (trip_id, settled_at DESC)",
  "CREATE UNIQUE INDEX IF NOT EXISTS idx_settlements_idempotency ON settlements (trip_id, idempotency_key)",
  "CREATE TABLE IF NOT EXISTS expense_audit_logs (id TEXT PRIMARY KEY, trip_id TEXT NOT NULL, expense_id TEXT, settlement_id TEXT, actor_id TEXT NOT NULL, actor_name TEXT NOT NULL, action TEXT NOT NULL, summary TEXT NOT NULL, created_at TEXT NOT NULL)",
  "CREATE INDEX IF NOT EXISTS idx_audit_trip ON expense_audit_logs (trip_id, created_at DESC)",
  "CREATE TABLE IF NOT EXISTS trip_notifications (id TEXT PRIMARY KEY, trip_id TEXT NOT NULL, kind TEXT NOT NULL, title TEXT NOT NULL, body TEXT NOT NULL, recipient_ids TEXT NOT NULL, related_id TEXT, reminder_key TEXT, is_read INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL)",
  "CREATE INDEX IF NOT EXISTS idx_notif_trip ON trip_notifications (trip_id, created_at DESC)",
];

export async function ensureSchema(db: D1Database): Promise<void> {
  if (schemaReady) return;
  // Create core tables first (trips without owner index until column verified below)
  await db.prepare(SCHEMA_STATEMENTS[0]).run();
  await db.prepare(SCHEMA_STATEMENTS[1]).run();
  try {
    const info = await db.prepare("PRAGMA table_info(trips)").all<{ name: string }>();
    const hasOwnerCol = (info.results ?? []).some((col) => col.name === "owner_username");
    if (!hasOwnerCol && (info.results ?? []).length > 0) {
      await db.prepare("ALTER TABLE trips ADD COLUMN owner_username TEXT").run();
    }
  } catch {
    // Ignore PRAGMA in mock tests
  }
  for (const sql of SCHEMA_STATEMENTS.slice(2)) {
    await db.prepare(sql).run();
  }
  schemaReady = true;
}

export function resetSchemaCacheForTests(): void {
  schemaReady = false;
}

export function jsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
    },
  });
}

export function errorResponse(message: string, status = 400): Response {
  return jsonResponse({ error: message }, status);
}

export function normalizeJoinCode(raw: string): string {
  return raw.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 6);
}

export function initialsOf(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "TR";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

export function extractRequesterIdentity(request: Request): string | null {
  const header = request.headers.get("x-trekko-user")?.trim();
  return header && header.length > 0 ? header : null;
}

export function getRequesterRole(
  trip: Trip,
  requester: string | null
): TripRole | null {
  return resolveTripRole(trip, requester);
}

export function isAuthorizedTripMember(
  trip: Trip,
  requester: string | null
): boolean {
  if (!requester) return false;
  return resolveTripRole(trip, requester) !== null;
}

export function validateTripExpensesOnServer(trip: Trip): string | null {
  const baseCurrency: CurrencyCode = trip.baseCurrency ?? "INR";
  for (const raw of trip.expenses ?? []) {
    const exp = normalizeExpenseRecord(raw as TripExpense, baseCurrency);
    const totalBase = exp.baseAmountMinor ?? 0;
    if (totalBase <= 0) {
      return `Expense “${exp.title || exp.id}” must have amount > 0.`;
    }
    const paidSum = (exp.payers ?? []).reduce((a, p) => a + Math.round(p.paidMinor || 0), 0);
    if (paidSum !== totalBase) {
      return `Expense “${exp.title}” payer contributions (${paidSum}) do not equal total (${totalBase}).`;
    }
    const shareSum = (exp.shares ?? [])
      .filter((s) => s.included)
      .reduce((a, s) => a + Math.round(s.shareMinor || 0), 0);
    if (shareSum !== totalBase) {
      return `Expense “${exp.title}” participant shares (${shareSum}) do not equal total (${totalBase}).`;
    }
  }
  return null;
}

export async function persistTripTransaction(
  db: D1Database,
  trip: Trip,
  now = new Date().toISOString()
): Promise<void> {
  const baseCurrency: CurrencyCode = trip.baseCurrency ?? "INR";
  const ownerUsername =
    trip.ownerUsername?.toLowerCase() ??
    trip.members.find((m) => m.role === "owner")?.username?.toLowerCase() ??
    null;
  const stmts: D1PreparedStatement[] = [];

  stmts.push(
    db
      .prepare(
        `INSERT INTO trips (id, join_code, name, destination, owner_username, data, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           join_code = excluded.join_code,
           name = excluded.name,
           destination = excluded.destination,
           owner_username = COALESCE(trips.owner_username, excluded.owner_username),
           data = excluded.data,
           updated_at = excluded.updated_at`
      )
      .bind(
        trip.id,
        normalizeJoinCode(trip.joinCode),
        trip.name,
        trip.destination,
        ownerUsername,
        JSON.stringify(trip),
        now
      )
  );

  stmts.push(db.prepare("DELETE FROM trip_members WHERE trip_id = ?").bind(trip.id));
  for (const m of trip.members ?? []) {
    stmts.push(
      db
        .prepare(
          `INSERT INTO trip_members (trip_id, member_id, username, display_name, initials, avatar, is_self, status, joined_at, left_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .bind(
          trip.id,
          m.id,
          m.username?.toLowerCase() ?? null,
          m.name,
          m.initials,
          m.avatar ?? null,
          m.isSelf ? 1 : 0,
          m.status ?? "active",
          m.joinedAt ?? now,
          m.leftAt ?? null
        )
    );
  }

  stmts.push(db.prepare("DELETE FROM expense_categories WHERE trip_id = ?").bind(trip.id));
  for (const c of trip.customCategories ?? []) {
    stmts.push(
      db
        .prepare(
          `INSERT INTO expense_categories (id, trip_id, label, default_sub, icon_key, is_custom, created_by)
           VALUES (?, ?, ?, ?, ?, 1, ?)`
        )
        .bind(c.id, trip.id, c.label, c.defaultSub, c.iconKey, c.createdBy ?? null)
    );
  }

  stmts.push(
    db
      .prepare(
        "DELETE FROM expense_item_allocations WHERE item_id IN (SELECT id FROM expense_items WHERE expense_id IN (SELECT id FROM expenses WHERE trip_id = ?))"
      )
      .bind(trip.id),
    db
      .prepare(
        "DELETE FROM expense_items WHERE expense_id IN (SELECT id FROM expenses WHERE trip_id = ?)"
      )
      .bind(trip.id),
    db
      .prepare(
        "DELETE FROM expense_payers WHERE expense_id IN (SELECT id FROM expenses WHERE trip_id = ?)"
      )
      .bind(trip.id),
    db
      .prepare(
        "DELETE FROM expense_shares WHERE expense_id IN (SELECT id FROM expenses WHERE trip_id = ?)"
      )
      .bind(trip.id),
    db.prepare("DELETE FROM expenses WHERE trip_id = ?").bind(trip.id)
  );

  for (const rawExp of trip.expenses ?? []) {
    const exp = normalizeExpenseRecord(rawExp, baseCurrency);
    stmts.push(
      db
        .prepare(
          `INSERT INTO expenses (
            id, trip_id, title, notes, location, linked_stop_id, category_id, sub_category,
            original_amount_minor, original_currency, exchange_rate, base_currency, base_amount_minor,
            split_method, expense_at, day_number, is_personal, is_private, is_reimbursement,
            reimbursement_status, reimbursed_minor, reimbursement_notes, receipt_name, receipt_mime,
            receipt_data_url, created_by_id, created_at, updated_at, version, idempotency_key
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .bind(
          exp.id,
          trip.id,
          exp.title,
          exp.notes ?? null,
          exp.location ?? null,
          exp.linkedStopId ?? null,
          exp.category,
          exp.subCategory,
          exp.originalAmountMinor ?? exp.baseAmountMinor ?? 0,
          exp.originalCurrency ?? baseCurrency,
          exp.exchangeRate ?? 1,
          exp.baseCurrency ?? baseCurrency,
          exp.baseAmountMinor ?? 0,
          exp.splitMethod ?? "equal",
          exp.expenseAt ?? now,
          exp.dayNumber,
          exp.isPersonal ? 1 : 0,
          exp.isPrivate ? 1 : 0,
          exp.isReimbursement ? 1 : 0,
          exp.reimbursementStatus ?? null,
          exp.reimbursedMinor ?? 0,
          exp.reimbursementNotes ?? null,
          exp.receipt?.name ?? null,
          exp.receipt?.mimeType ?? null,
          exp.receipt?.dataUrl ?? null,
          exp.createdById ?? exp.paidById,
          exp.createdAt ?? now,
          exp.updatedAt ?? now,
          exp.version ?? 1,
          exp.idempotencyKey ?? null
        )
    );

    for (const payer of exp.payers ?? []) {
      stmts.push(
        db
          .prepare("INSERT INTO expense_payers (expense_id, member_id, paid_minor) VALUES (?, ?, ?)")
          .bind(exp.id, payer.memberId, payer.paidMinor)
      );
    }

    for (const share of exp.shares ?? []) {
      stmts.push(
        db
          .prepare(
            `INSERT INTO expense_shares (expense_id, member_id, share_minor, percent_bps, exact_minor, weight_shares, adjustment_minor, included)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .bind(
            exp.id,
            share.memberId,
            share.shareMinor,
            share.percentBps ?? null,
            share.exactMinor ?? null,
            share.weightShares ?? null,
            share.adjustmentMinor ?? null,
            share.included ? 1 : 0
          )
      );
    }

    if (exp.itemizedBill) {
      for (const item of exp.itemizedBill.items) {
        stmts.push(
          db
            .prepare(
              `INSERT INTO expense_items (id, expense_id, name, quantity, unit_price_minor, discount_minor, tax_minor, tip_minor, service_minor, delivery_minor)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
            )
            .bind(
              item.id,
              exp.id,
              item.name,
              item.quantity,
              item.unitPriceMinor,
              item.discountMinor,
              exp.itemizedBill.taxMinor,
              exp.itemizedBill.tipMinor,
              exp.itemizedBill.serviceMinor,
              exp.itemizedBill.deliveryMinor
            )
        );
        for (const memberId of item.assignedToIds) {
          stmts.push(
            db
              .prepare("INSERT INTO expense_item_allocations (item_id, member_id, weight) VALUES (?, ?, ?)")
              .bind(item.id, memberId, item.weightByMemberId?.[memberId] ?? 1)
          );
        }
      }
    }
  }

  stmts.push(db.prepare("DELETE FROM settlements WHERE trip_id = ?").bind(trip.id));
  for (const s of trip.settlements ?? []) {
    stmts.push(
      db
        .prepare(
          `INSERT INTO settlements (
            id, trip_id, from_member_id, to_member_id, amount_minor, currency, exchange_rate,
            base_amount_minor, method, settled_at, reference_id, proof_data_url, upi_id, notes,
            status, confirmed_by_id, confirmed_at, reimbursement_expense_id, idempotency_key, created_by_id
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .bind(
          s.id,
          trip.id,
          s.fromMemberId,
          s.toMemberId,
          s.amountMinor,
          s.currency,
          s.exchangeRate,
          s.baseAmountMinor,
          s.method,
          s.settledAt,
          s.referenceId ?? null,
          s.proofDataUrl ?? null,
          s.upiId ?? null,
          s.notes ?? null,
          s.status,
          s.confirmedById ?? null,
          s.confirmedAt ?? null,
          s.reimbursementExpenseId ?? null,
          s.idempotencyKey,
          s.createdById
        )
    );
  }

  stmts.push(db.prepare("DELETE FROM expense_audit_logs WHERE trip_id = ?").bind(trip.id));
  for (const log of (trip.activityLogs ?? []).slice(0, 150)) {
    stmts.push(
      db
        .prepare(
          `INSERT INTO expense_audit_logs (id, trip_id, expense_id, settlement_id, actor_id, actor_name, action, summary, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .bind(
          log.id,
          trip.id,
          log.expenseId ?? null,
          log.settlementId ?? null,
          log.actorId,
          log.actorName,
          log.action,
          log.summary,
          log.createdAt
        )
    );
  }

  stmts.push(db.prepare("DELETE FROM trip_notifications WHERE trip_id = ?").bind(trip.id));
  for (const n of (trip.notifications ?? []).slice(0, 100)) {
    stmts.push(
      db
        .prepare(
          `INSERT INTO trip_notifications (id, trip_id, kind, title, body, recipient_ids, related_id, reminder_key, is_read, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .bind(
          n.id,
          trip.id,
          n.kind,
          n.title,
          n.body,
          JSON.stringify(n.recipientIds ?? []),
          n.relatedId ?? null,
          n.reminderKey ?? null,
          n.read ? 1 : 0,
          n.createdAt
        )
    );
  }

  if (typeof db.batch === "function") {
    await db.batch(stmts);
  } else {
    for (const stmt of stmts) {
      await stmt.run();
    }
  }
}

function generateMixedAlphanumericCode(): string {
  const rand = (max: number) => {
    const buf = new Uint32Array(1);
    crypto.getRandomValues(buf);
    return buf[0] % max;
  };
  const chars = [
    ALPHA_CHARS[rand(ALPHA_CHARS.length)],
    ALPHA_CHARS[rand(ALPHA_CHARS.length)],
    ALPHA_CHARS[rand(ALPHA_CHARS.length)],
    NUM_CHARS[rand(NUM_CHARS.length)],
    NUM_CHARS[rand(NUM_CHARS.length)],
    NUM_CHARS[rand(NUM_CHARS.length)],
  ];
  for (let i = chars.length - 1; i > 0; i -= 1) {
    const j = rand(i + 1);
    const tmp = chars[i];
    chars[i] = chars[j];
    chars[j] = tmp;
  }
  return chars.join("");
}

export async function findAvailableJoinCode(
  db: D1Database,
  preferred?: string
): Promise<string> {
  const cleanPreferred = preferred ? normalizeJoinCode(preferred) : "";
  const hasMixed =
    /[A-Z]/.test(cleanPreferred) && /[0-9]/.test(cleanPreferred);
  if (cleanPreferred.length === 6 && hasMixed) {
    const existing = await db
      .prepare("SELECT id FROM trips WHERE UPPER(join_code) = ?")
      .bind(cleanPreferred)
      .first<{ id: string }>();
    if (!existing) return cleanPreferred;
  }

  for (let i = 0; i < 30; i += 1) {
    const candidate = generateMixedAlphanumericCode();
    const existing = await db
      .prepare("SELECT id FROM trips WHERE UPPER(join_code) = ?")
      .bind(candidate)
      .first<{ id: string }>();
    if (!existing) return candidate;
  }
  return `T${String(Date.now()).slice(-4)}K`;
}

export function parseStoredTrip(raw: string): StoredTrip | null {
  try {
    const parsed = JSON.parse(raw) as StoredTrip;
    if (!parsed || typeof parsed.id !== "string" || typeof parsed.joinCode !== "string") {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}
