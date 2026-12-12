export interface D1PreparedStatement {
  bind(...values: unknown[]): D1PreparedStatement;
  first<T = Record<string, unknown>>(column?: string): Promise<T | null>;
  all<T = Record<string, unknown>>(): Promise<{ results: T[]; success: boolean }>;
  run(): Promise<{ success: boolean; meta?: { changes?: number } }>;
}

export interface D1Database {
  prepare(query: string): D1PreparedStatement;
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

export interface StoredMember {
  id: string;
  name: string;
  initials: string;
  isSelf?: boolean;
  avatar?: string;
}

export interface StoredTrip {
  id: string;
  name: string;
  destination: string;
  joinCode: string;
  members: StoredMember[];
  days: unknown[];
  expenses: unknown[];
  packingTasks: unknown[];
  settledTransfers: Record<string, boolean>;
  [key: string]: unknown;
}

let schemaReady = false;

export async function ensureSchema(db: D1Database): Promise<void> {
  if (schemaReady) return;
  await db
    .prepare(
      "CREATE TABLE IF NOT EXISTS trips (id TEXT PRIMARY KEY, join_code TEXT NOT NULL UNIQUE, name TEXT NOT NULL, destination TEXT NOT NULL, data TEXT NOT NULL, updated_at TEXT NOT NULL)"
    )
    .run();
  await db
    .prepare("CREATE INDEX IF NOT EXISTS idx_trips_join_code ON trips (join_code)")
    .run();
  await db
    .prepare(
      "CREATE TABLE IF NOT EXISTS users (username TEXT PRIMARY KEY, display_name TEXT NOT NULL, salt TEXT NOT NULL, password_hash TEXT NOT NULL, created_at TEXT NOT NULL)"
    )
    .run();
  schemaReady = true;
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
  return raw.replace(/\D/g, "").slice(0, 6);
}

export function initialsOf(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "TR";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

export async function findAvailableJoinCode(
  db: D1Database,
  preferred?: string
): Promise<string> {
  const cleanPreferred = preferred ? normalizeJoinCode(preferred) : "";
  if (cleanPreferred.length === 6) {
    const existing = await db
      .prepare("SELECT id FROM trips WHERE join_code = ?")
      .bind(cleanPreferred)
      .first<{ id: string }>();
    if (!existing) return cleanPreferred;
  }

  for (let i = 0; i < 20; i += 1) {
    const buf = new Uint32Array(1);
    crypto.getRandomValues(buf);
    const candidate = String(100000 + (buf[0] % 900000));
    const existing = await db
      .prepare("SELECT id FROM trips WHERE join_code = ?")
      .bind(candidate)
      .first<{ id: string }>();
    if (!existing) return candidate;
  }
  return String(100000 + (Date.now() % 900000));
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
