import {
  normalizeExpenseRecord,
  normalizeRecordedPayments,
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
  TREKKO_SESSION_SECRET?: string;
  GOOGLE_CLIENT_ID?: string;
  GOOGLE_CLIENT_SECRET?: string;
  VITE_TREKKO_CLOUD_DB?: string;
}

export interface PagesContext<P = Record<string, string>> {
  request: Request;
  env: Env;
  params: P;
}

export type StoredMember = Traveler;
export type StoredTrip = Trip;

const ALPHA_CHARS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
const NUM_CHARS = "0123456789";
const NUMCHAR_ALPHABET = `${ALPHA_CHARS}${NUM_CHARS}`;

let schemaReady = false;
let cachedHmacSecret: string | null = null;

export function toHex(bytes: ArrayBuffer | Uint8Array): string {
  const arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  return Array.from(arr, (b) => b.toString(16).padStart(2, "0")).join("");
}

export function timingSafeEqualHex(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

function toBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromBase64Url(input: string): Uint8Array | null {
  try {
    const padded = input.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((input.length + 3) % 4);
    const bin = atob(padded);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i += 1) {
      out[i] = bin.charCodeAt(i);
    }
    return out;
  } catch {
    return null;
  }
}

const SCHEMA_STATEMENTS = [
  "CREATE TABLE IF NOT EXISTS trips (id TEXT PRIMARY KEY, join_code TEXT NOT NULL UNIQUE, name TEXT NOT NULL, destination TEXT NOT NULL, owner_username TEXT, simplify_debts INTEGER DEFAULT 1, data TEXT NOT NULL, updated_at TEXT NOT NULL)",
  "CREATE INDEX IF NOT EXISTS idx_trips_join_code ON trips (join_code)",
  "CREATE INDEX IF NOT EXISTS idx_trips_owner ON trips (owner_username)",
  "CREATE TABLE IF NOT EXISTS trip_write_guard (snapshot_valid INTEGER NOT NULL CHECK (snapshot_valid = 1))",
  "CREATE TABLE IF NOT EXISTS users (username TEXT PRIMARY KEY, display_name TEXT NOT NULL, salt TEXT NOT NULL, password_hash TEXT NOT NULL, created_at TEXT NOT NULL)",
  "CREATE TABLE IF NOT EXISTS password_attempts (bucket TEXT PRIMARY KEY, window_start INTEGER NOT NULL, attempts INTEGER NOT NULL)",
  "CREATE INDEX IF NOT EXISTS idx_password_attempts_window ON password_attempts (window_start)",
  "CREATE TABLE IF NOT EXISTS google_signin_flows (state TEXT PRIMARY KEY, verifier TEXT NOT NULL, proof_hash TEXT NOT NULL, join_code TEXT, expires_at INTEGER NOT NULL, username TEXT, display_name TEXT)",
  "CREATE INDEX IF NOT EXISTS idx_google_signin_flows_expiry ON google_signin_flows (expires_at)",
  "CREATE TABLE IF NOT EXISTS google_signin_outcomes (state TEXT PRIMARY KEY REFERENCES google_signin_flows(state) ON DELETE CASCADE, stage TEXT NOT NULL, detail TEXT, recorded_at INTEGER NOT NULL)",
  "CREATE TABLE IF NOT EXISTS google_accounts (subject TEXT PRIMARY KEY, username TEXT NOT NULL UNIQUE)",
  "CREATE TABLE IF NOT EXISTS app_config (key TEXT PRIMARY KEY, value TEXT NOT NULL)",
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
  "CREATE TABLE IF NOT EXISTS settlements (id TEXT PRIMARY KEY, trip_id TEXT NOT NULL, from_member_id TEXT NOT NULL, to_member_id TEXT NOT NULL, amount_minor INTEGER NOT NULL, currency TEXT NOT NULL, exchange_rate REAL NOT NULL DEFAULT 1, base_amount_minor INTEGER NOT NULL, method TEXT NOT NULL, settled_at TEXT NOT NULL, reference_id TEXT, proof_data_url TEXT, upi_id TEXT, notes TEXT, status TEXT NOT NULL DEFAULT 'confirmed', confirmed_by_id TEXT, confirmed_at TEXT, rejected_by_id TEXT, rejected_at TEXT, rejection_reason TEXT, cancelled_at TEXT, reversed_at TEXT, reversed_by_id TEXT, reversal_reason TEXT, is_advance_payment INTEGER DEFAULT 0, reimbursement_expense_id TEXT, idempotency_key TEXT NOT NULL, created_by_id TEXT NOT NULL)",
  "CREATE INDEX IF NOT EXISTS idx_settlements_trip ON settlements (trip_id, settled_at DESC)",
  "CREATE UNIQUE INDEX IF NOT EXISTS idx_settlements_idempotency ON settlements (trip_id, idempotency_key)",
  "CREATE TABLE IF NOT EXISTS expense_audit_logs (id TEXT PRIMARY KEY, trip_id TEXT NOT NULL, expense_id TEXT, settlement_id TEXT, actor_id TEXT NOT NULL, actor_name TEXT NOT NULL, action TEXT NOT NULL, summary TEXT NOT NULL, created_at TEXT NOT NULL)",
  "CREATE INDEX IF NOT EXISTS idx_audit_trip ON expense_audit_logs (trip_id, created_at DESC)",
  "CREATE TABLE IF NOT EXISTS trip_notifications (id TEXT PRIMARY KEY, trip_id TEXT NOT NULL, kind TEXT NOT NULL, title TEXT NOT NULL, body TEXT NOT NULL, recipient_ids TEXT NOT NULL, related_id TEXT, reminder_key TEXT, is_read INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL)",
  "CREATE INDEX IF NOT EXISTS idx_notif_trip ON trip_notifications (trip_id, created_at DESC)",
  "CREATE TABLE IF NOT EXISTS expense_comments (id TEXT PRIMARY KEY, trip_id TEXT NOT NULL, expense_id TEXT NOT NULL, author_id TEXT NOT NULL, author_name TEXT NOT NULL, text TEXT NOT NULL, created_at TEXT NOT NULL, edited_at TEXT, deleted_at TEXT)",
  "CREATE INDEX IF NOT EXISTS idx_exp_comments ON expense_comments (trip_id, expense_id, created_at ASC)",
  "CREATE TABLE IF NOT EXISTS expense_disputes (id TEXT PRIMARY KEY, trip_id TEXT NOT NULL, expense_id TEXT NOT NULL, raised_by_id TEXT NOT NULL, raised_by_name TEXT NOT NULL, reason TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'open', created_at TEXT NOT NULL, resolved_by_id TEXT, resolved_by_name TEXT, resolved_at TEXT, resolution_note TEXT)",
  "CREATE INDEX IF NOT EXISTS idx_exp_disputes ON expense_disputes (trip_id, expense_id, created_at DESC)",
  "CREATE TABLE IF NOT EXISTS expense_versions (id TEXT PRIMARY KEY, trip_id TEXT NOT NULL, expense_id TEXT NOT NULL, version INTEGER NOT NULL, edited_by_id TEXT NOT NULL, edited_by_name TEXT NOT NULL, edited_at TEXT NOT NULL, summary TEXT NOT NULL, previous_amount_minor INTEGER, previous_split_method TEXT)",
  "CREATE INDEX IF NOT EXISTS idx_exp_versions ON expense_versions (trip_id, expense_id, version DESC)",
  "CREATE TABLE IF NOT EXISTS category_budgets (trip_id TEXT NOT NULL, category_id TEXT NOT NULL, budget_inr INTEGER NOT NULL, updated_by TEXT, updated_at TEXT NOT NULL, PRIMARY KEY (trip_id, category_id))",
  "CREATE TABLE IF NOT EXISTS notification_reads (notification_id TEXT NOT NULL, trip_id TEXT NOT NULL, reader_id TEXT NOT NULL, read_at TEXT NOT NULL, PRIMARY KEY (notification_id, reader_id))",
  "CREATE INDEX IF NOT EXISTS idx_notif_reads_trip ON notification_reads (trip_id, reader_id)",
  "CREATE TABLE IF NOT EXISTS saved_split_presets (id TEXT PRIMARY KEY, trip_id TEXT NOT NULL, name TEXT NOT NULL, split_method TEXT NOT NULL, config_json TEXT NOT NULL, created_by TEXT, created_at TEXT NOT NULL)",
  "CREATE INDEX IF NOT EXISTS idx_split_presets_trip ON saved_split_presets (trip_id)",
];

async function ensureColumns(
  db: D1Database,
  table: string,
  additions: [string, string][]
): Promise<void> {
  try {
    const info = await db.prepare(`PRAGMA table_info(${table})`).all<{ name: string }>();
    const existing = new Set((info.results ?? []).map((col) => col.name));
    if (existing.size === 0) return;
    for (const [col, def] of additions) {
      if (!existing.has(col)) {
        await db.prepare(`ALTER TABLE ${table} ADD COLUMN ${col} ${def}`).run();
      }
    }
  } catch {
    // Ignore PRAGMA errors on constrained mocks
  }
}

export async function ensureSchema(db: D1Database): Promise<void> {
  if (schemaReady) return;
  await db.prepare(SCHEMA_STATEMENTS[0]).run();
  await db.prepare(SCHEMA_STATEMENTS[1]).run();
  await ensureColumns(db, "trips", [
    ["owner_username", "TEXT"],
    ["simplify_debts", "INTEGER DEFAULT 1"],
  ]);
  for (const sql of SCHEMA_STATEMENTS.slice(2)) {
    await db.prepare(sql).run();
  }
  await ensureColumns(db, "settlements", [
    ["rejected_by_id", "TEXT"],
    ["rejected_at", "TEXT"],
    ["rejection_reason", "TEXT"],
    ["cancelled_at", "TEXT"],
    ["reversed_at", "TEXT"],
    ["reversed_by_id", "TEXT"],
    ["reversal_reason", "TEXT"],
    ["is_advance_payment", "INTEGER DEFAULT 0"],
  ]);
  schemaReady = true;
}

export function resetSchemaCacheForTests(): void {
  schemaReady = false;
  cachedHmacSecret = null;
}

async function getHmacSecret(db: D1Database, env?: Env): Promise<string> {
  if (env?.TREKKO_SESSION_SECRET?.trim()) {
    return env.TREKKO_SESSION_SECRET.trim();
  }
  if (cachedHmacSecret) return cachedHmacSecret;

  try {
    const row = await db
      .prepare("SELECT value FROM app_config WHERE key = ?")
      .bind("session_hmac_secret")
      .first<{ value: string }>();
    if (row?.value) {
      cachedHmacSecret = row.value;
      return row.value;
    }
    const generated = toHex(crypto.getRandomValues(new Uint8Array(32)));
    await db
      .prepare("INSERT OR IGNORE INTO app_config (key, value) VALUES (?, ?)")
      .bind("session_hmac_secret", generated)
      .run();
    const confirm = await db
      .prepare("SELECT value FROM app_config WHERE key = ?")
      .bind("session_hmac_secret")
      .first<{ value: string }>();
    if (!confirm?.value) throw new Error("Session signing key is unavailable.");
    cachedHmacSecret = confirm.value;
    return cachedHmacSecret;
  } catch {
    // Never mint sessions with a temporary key that another worker cannot verify.
    throw new Error("Session signing key is unavailable.");
  }
}

async function signHmac(secret: string, data: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(data));
  return toBase64Url(new Uint8Array(sig));
}

export interface SessionTokenClaims {
  sub: string;
  name: string;
  iat: number;
  exp: number;
}

const SESSION_MAX_AGE = 60 * 60 * 24 * 30;

export async function issueSessionToken(
  db: D1Database,
  username: string,
  displayName: string,
  env?: Env
): Promise<string> {
  const secret = await getHmacSecret(db, env);
  const nowSec = Math.floor(Date.now() / 1000);
  const claims: SessionTokenClaims = {
    sub: username.trim().toLowerCase(),
    name: displayName.trim() || username,
    iat: nowSec,
    exp: nowSec + SESSION_MAX_AGE,
  };
  const payloadB64 = toBase64Url(new TextEncoder().encode(JSON.stringify(claims)));
  const sigB64 = await signHmac(secret, payloadB64);
  return `${payloadB64}.${sigB64}`;
}

export async function verifySessionToken(
  db: D1Database,
  token: string,
  env?: Env
): Promise<SessionTokenClaims | null> {
  const parts = token.trim().split(".");
  if (parts.length !== 2) return null;
  const [payloadB64, sigB64] = parts;
  if (!payloadB64 || !sigB64) return null;

  const secret = await getHmacSecret(db, env);
  const expectedSig = await signHmac(secret, payloadB64);
  if (!timingSafeEqualHex(sigB64, expectedSig)) return null;

  const bytes = fromBase64Url(payloadB64);
  if (!bytes) return null;
  try {
    const claims = JSON.parse(new TextDecoder().decode(bytes)) as SessionTokenClaims;
    if (!claims?.sub || typeof claims.exp !== "number") return null;
    if (claims.exp < Math.floor(Date.now() / 1000)) return null;
    return {
      sub: claims.sub.trim().toLowerCase(),
      name: claims.name || claims.sub,
      iat: claims.iat,
      exp: claims.exp,
    };
  } catch {
    return null;
  }
}

function parseCookieValue(request: Request, cookieName: string): string | null {
  const raw = request.headers.get("cookie");
  if (!raw) return null;
  for (const part of raw.split(";")) {
    const idx = part.indexOf("=");
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    if (key === cookieName) {
      return decodeURIComponent(part.slice(idx + 1).trim());
    }
  }
  return null;
}

/**
 * Authenticates the requester strictly from a cryptographically verified Bearer
 * session token or HttpOnly session cookie. Unverified `x-trekko-user` headers are rejected.
 */
export async function extractAuthenticatedRequester(
  request: Request,
  db: D1Database,
  env?: Env
): Promise<string | null> {
  const expectedAccount = request.headers.get("x-trekko-account")?.trim().toLowerCase();
  const authHeader = request.headers.get("authorization") ?? "";
  if (authHeader.toLowerCase().startsWith("bearer ")) {
    const token = authHeader.slice(7).trim();
    const claims = await verifySessionToken(db, token, env);
    if (claims?.sub) return !expectedAccount || expectedAccount === claims.sub ? claims.sub : null;
  }
  const cookieToken = parseCookieValue(request, "trekko_session");
  if (cookieToken) {
    const claims = await verifySessionToken(db, cookieToken, env);
    if (claims?.sub) return !expectedAccount || expectedAccount === claims.sub ? claims.sub : null;
  }
  return null;
}

export function sessionCookieHeader(token: string, request: Request): string {
  const secure = new URL(request.url).protocol === "https:" ? "; Secure" : "";
  return `trekko_session=${encodeURIComponent(token)}; HttpOnly; Path=/; Max-Age=${token ? SESSION_MAX_AGE : 0}; SameSite=Lax${secure}`;
}

export function jsonResponse(
  data: unknown,
  status = 200,
  extraHeaders?: Record<string, string>
): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      ...extraHeaders,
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

export function findMemberForAuth(
  trip: Trip,
  authUsername: string | null
): Traveler | null {
  if (!authUsername) return null;
  const q = authUsername.trim().toLowerCase();
  const byUsername = trip.members.find(
    (m) => m.status !== "left" && m.username?.toLowerCase() === q
  );
  if (byUsername) return byUsername;

  if (trip.ownerUsername && trip.ownerUsername.trim().toLowerCase() === q) {
    return (
      trip.members.find((m) => m.id === trip.ownerMemberId && m.status !== "left") ??
      trip.members.find((m) => m.role === "owner" && m.status !== "left") ??
      null
    );
  }
  const byId = trip.members.find(
    (m) => m.status !== "left" && !m.username && m.id.toLowerCase() === q
  );
  return byId ?? null;
}

/** Strips large base64 receipt/proof images during frequent workspace polling. */
export function stripHeavyMediaForPoll(trip: Trip): Trip {
  return {
    ...trip,
    expenses: (trip.expenses ?? []).map((exp) =>
      exp.receipt?.dataUrl
        ? {
            ...exp,
            receipt: {
              ...exp.receipt,
              hasDataUrl: true,
              dataUrl: "",
            },
          }
        : exp
    ),
    settlements: (trip.settlements ?? []).map((st) =>
      st.proofDataUrl
        ? {
            ...st,
            hasProofDataUrl: true,
            proofDataUrl: undefined,
          }
        : st
    ),
  };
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

// D1 batches execute in one transaction. Abort before replacing any rows if
// another request changed the trip between reading it and saving it.
export function tripSnapshotGuard(db: D1Database, tripId: string, snapshot: string | null) {
  return db.prepare(
    `INSERT INTO trip_write_guard (snapshot_valid)
     SELECT 0 WHERE (SELECT data FROM trips WHERE id = ?) IS NOT ?`
  ).bind(tripId, snapshot);
}

export async function persistTripTransaction(
  db: D1Database,
  trip: Trip,
  now = new Date().toISOString(),
  expectedSnapshot?: string | null
): Promise<void> {
  const baseCurrency: CurrencyCode = trip.baseCurrency ?? "INR";
  const ownerUsername =
    trip.ownerUsername?.toLowerCase() ??
    trip.members.find((m) => m.role === "owner")?.username?.toLowerCase() ??
    null;
  const stmts: D1PreparedStatement[] = [];

  if (expectedSnapshot !== undefined) {
    stmts.push(tripSnapshotGuard(db, trip.id, expectedSnapshot));
  }

  stmts.push(
    db
      .prepare(
        `INSERT INTO trips (id, join_code, name, destination, owner_username, simplify_debts, data, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           join_code = excluded.join_code,
           name = excluded.name,
           destination = excluded.destination,
           owner_username = COALESCE(trips.owner_username, excluded.owner_username),
           simplify_debts = excluded.simplify_debts,
           data = excluded.data,
           updated_at = excluded.updated_at`
      )
      .bind(
        trip.id,
        normalizeJoinCode(trip.joinCode),
        trip.name,
        trip.destination,
        ownerUsername,
        trip.simplifyDebts === false ? 0 : 1,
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

  stmts.push(db.prepare("DELETE FROM category_budgets WHERE trip_id = ?").bind(trip.id));
  for (const [catId, budgetInr] of Object.entries(trip.categoryBudgetsINR ?? {})) {
    if (budgetInr > 0) {
      stmts.push(
        db
          .prepare(
            `INSERT INTO category_budgets (trip_id, category_id, budget_inr, updated_by, updated_at)
             VALUES (?, ?, ?, ?, ?)`
          )
          .bind(trip.id, catId, Math.round(budgetInr), ownerUsername, now)
      );
    }
  }

  stmts.push(db.prepare("DELETE FROM saved_split_presets WHERE trip_id = ?").bind(trip.id));
  for (const p of trip.savedSplitPresets ?? []) {
    stmts.push(
      db
        .prepare(
          `INSERT INTO saved_split_presets (id, trip_id, name, split_method, config_json, created_by, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)`
        )
        .bind(
          p.id,
          trip.id,
          p.name,
          p.splitMethod,
          JSON.stringify(p),
          ownerUsername,
          now
        )
    );
  }

  stmts.push(
    db
      .prepare(
        "DELETE FROM expense_item_allocations WHERE item_id IN (SELECT id FROM expense_items WHERE expense_id IN (SELECT id FROM expenses WHERE trip_id = ?))"
      )
      .bind(trip.id),
    db
      .prepare("DELETE FROM expense_items WHERE expense_id IN (SELECT id FROM expenses WHERE trip_id = ?)")
      .bind(trip.id),
    db
      .prepare("DELETE FROM expense_payers WHERE expense_id IN (SELECT id FROM expenses WHERE trip_id = ?)")
      .bind(trip.id),
    db
      .prepare("DELETE FROM expense_shares WHERE expense_id IN (SELECT id FROM expenses WHERE trip_id = ?)")
      .bind(trip.id),
    db.prepare("DELETE FROM expense_comments WHERE trip_id = ?").bind(trip.id),
    db.prepare("DELETE FROM expense_disputes WHERE trip_id = ?").bind(trip.id),
    db.prepare("DELETE FROM expense_versions WHERE trip_id = ?").bind(trip.id),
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
          exp.receipt?.dataUrl || null,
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
        for (const memberId of Array.from(new Set(item.assignedToIds))) {
          stmts.push(
            db
              .prepare("INSERT OR REPLACE INTO expense_item_allocations (item_id, member_id, weight) VALUES (?, ?, ?)")
              .bind(item.id, memberId, item.weightByMemberId?.[memberId] ?? 1)
          );
        }
      }
    }

    for (const cmt of exp.comments ?? []) {
      stmts.push(
        db
          .prepare(
            `INSERT INTO expense_comments (id, trip_id, expense_id, author_id, author_name, text, created_at, edited_at, deleted_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .bind(
            cmt.id,
            trip.id,
            exp.id,
            cmt.authorId,
            cmt.authorName,
            cmt.text,
            cmt.createdAt,
            cmt.editedAt ?? null,
            cmt.deletedAt ?? null
          )
      );
    }

    for (const disp of exp.disputes ?? []) {
      stmts.push(
        db
          .prepare(
            `INSERT INTO expense_disputes (id, trip_id, expense_id, raised_by_id, raised_by_name, reason, status, created_at, resolved_by_id, resolved_by_name, resolved_at, resolution_note)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .bind(
            disp.id,
            trip.id,
            exp.id,
            disp.raisedById,
            disp.raisedByName,
            disp.reason,
            disp.status,
            disp.createdAt,
            disp.resolvedById ?? null,
            disp.resolvedByName ?? null,
            disp.resolvedAt ?? null,
            disp.resolutionNote ?? null
          )
      );
    }

    const seenVersions = new Set<number>();
    for (const ver of exp.versionHistory ?? []) {
      if (seenVersions.has(ver.version)) continue;
      seenVersions.add(ver.version);
      stmts.push(
        db
          .prepare(
            `INSERT OR REPLACE INTO expense_versions (id, trip_id, expense_id, version, edited_by_id, edited_by_name, edited_at, summary, previous_amount_minor, previous_split_method)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .bind(
            `${exp.id}-v${ver.version}`,
            trip.id,
            exp.id,
            ver.version,
            ver.editedById,
            ver.editedByName,
            ver.editedAt,
            ver.summary,
            ver.previousAmountMinor ?? null,
            ver.previousSplitMethod ?? null
          )
      );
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
            status, confirmed_by_id, confirmed_at, rejected_by_id, rejected_at, rejection_reason,
            cancelled_at, reversed_at, reversed_by_id, reversal_reason, is_advance_payment,
            reimbursement_expense_id, idempotency_key, created_by_id
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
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
          s.rejectedById ?? null,
          s.rejectedAt ?? null,
          s.rejectionReason ?? null,
          s.cancelledAt ?? null,
          s.reversedAt ?? null,
          s.reversedById ?? null,
          s.reversalReason ?? null,
          s.isAdvancePayment ? 1 : 0,
          s.reimbursementExpenseId ?? null,
          s.idempotencyKey,
          s.createdById
        )
    );
  }

  stmts.push(db.prepare("DELETE FROM expense_audit_logs WHERE trip_id = ?").bind(trip.id));
  for (const log of (trip.activityLogs ?? []).slice(0, 500)) {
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
  stmts.push(db.prepare("DELETE FROM notification_reads WHERE trip_id = ?").bind(trip.id));
  for (const n of (trip.notifications ?? []).slice(0, 200)) {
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
    for (const readerId of Array.from(new Set(n.readByIds ?? []))) {
      stmts.push(
        db
          .prepare(
            `INSERT OR REPLACE INTO notification_reads (notification_id, trip_id, reader_id, read_at)
             VALUES (?, ?, ?, ?)`
          )
          .bind(n.id, trip.id, readerId, now)
      );
    }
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
    const range = 0x1_0000_0000;
    const limit = range - (range % max);
    const buf = new Uint32Array(1);
    while (true) {
      crypto.getRandomValues(buf);
      if (buf[0] < limit) return buf[0] % max;
    }
  };
  for (let attempt = 0; attempt < 16; attempt += 1) {
    let out = "";
    for (let j = 0; j < 6; j += 1) {
      out += NUMCHAR_ALPHABET[rand(NUMCHAR_ALPHABET.length)];
    }
    if (/[A-Z]/.test(out) && /[0-9]/.test(out)) return out;
  }
  const chars = [
    ALPHA_CHARS[rand(ALPHA_CHARS.length)],
    NUM_CHARS[rand(NUM_CHARS.length)],
    NUMCHAR_ALPHABET[rand(NUMCHAR_ALPHABET.length)],
    NUMCHAR_ALPHABET[rand(NUMCHAR_ALPHABET.length)],
    NUMCHAR_ALPHABET[rand(NUMCHAR_ALPHABET.length)],
    NUMCHAR_ALPHABET[rand(NUMCHAR_ALPHABET.length)],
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

  for (let i = 0; i < 40; i += 1) {
    const candidate = generateMixedAlphanumericCode();
    const existing = await db
      .prepare("SELECT id FROM trips WHERE UPPER(join_code) = ?")
      .bind(candidate)
      .first<{ id: string }>();
    if (!existing) return candidate;
  }
  return generateMixedAlphanumericCode();
}

export function parseStoredTrip(raw: string): StoredTrip | null {
  try {
    const parsed = JSON.parse(raw) as StoredTrip;
    if (!parsed || typeof parsed.id !== "string" || typeof parsed.joinCode !== "string") {
      return null;
    }
    return normalizeRecordedPayments(parsed);
  } catch {
    return null;
  }
}
