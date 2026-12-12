import type { SettlementRecord, Trip, TripExpense } from "@/types/trip";

export interface CloudHealth {
  ok: boolean;
  database: string;
  env: string;
  cloudDb: boolean;
  tripCount: number;
}

export interface AuthUser {
  username: string;
  displayName: string;
}

export interface CloudAuthResult {
  ok: boolean;
  user?: AuthUser;
  isNew?: boolean;
  offlineFallback?: boolean;
  error?: string;
}

export interface CloudWriteResult {
  ok: boolean;
  retriable: boolean;
  conflict?: boolean;
  forbidden?: boolean;
  trip?: Trip;
  error?: string;
}

const LOCAL_USERS_KEY = "trekko-local-users-v1";
const AUTH_STORAGE_KEY = "trekko-auth-v1";
const DEVICE_UID_KEY = "trekko-device-uid-v1";

/** Returns a stable per-device fallback identifier when using offline-only mode. */
export function getStableLocalDeviceId(): string {
  try {
    const existing = window.localStorage.getItem(DEVICE_UID_KEY);
    if (existing && existing.trim()) return existing.trim();
    const generated =
      typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
        ? `local-${crypto.randomUUID().slice(0, 12)}`
        : `local-${Math.random().toString(36).slice(2, 12)}`;
    window.localStorage.setItem(DEVICE_UID_KEY, generated);
    return generated;
  } catch {
    return "local-device";
  }
}

function resolveHeaderUsername(raw?: string | null): string | null {
  const clean = raw?.trim().toLowerCase();
  if (!clean) return null;
  if (clean === "local") return getStableLocalDeviceId();
  return clean;
}

export function getAuthHeaders(explicitUsername?: string): Record<string, string> {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  const explicit = resolveHeaderUsername(explicitUsername);
  if (explicit) {
    headers["x-trekko-user"] = explicit;
    return headers;
  }
  try {
    const raw = window.localStorage.getItem(AUTH_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as { username?: string };
      const resolved = resolveHeaderUsername(parsed?.username);
      if (resolved) {
        headers["x-trekko-user"] = resolved;
      }
    }
  } catch {
    // Ignore storage lookup error
  }
  return headers;
}

interface LocalUserRecord {
  username: string;
  displayName: string;
  salt: string;
  hash: string;
}

async function hashLocal(password: string, salt: string): Promise<string> {
  const bytes = new TextEncoder().encode(`${salt}:${password}`);
  if (typeof crypto !== "undefined" && crypto.subtle) {
    const digest = await crypto.subtle.digest("SHA-256", bytes);
    return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
  }
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

async function localOfflineAuth(username: string, password: string): Promise<CloudAuthResult> {
  const cleanUser = username.trim();
  const key = cleanUser.toLowerCase();
  if (key.length < 2) return { ok: false, error: "Username must be at least 2 characters." };
  if (password.length < 4) return { ok: false, error: "Password must be at least 4 characters." };

  let records: Record<string, LocalUserRecord> = {};
  try {
    const raw = window.localStorage.getItem(LOCAL_USERS_KEY);
    if (raw) records = JSON.parse(raw) as Record<string, LocalUserRecord>;
  } catch {
    records = {};
  }

  const existing = records[key];
  if (existing) {
    const check = await hashLocal(password, existing.salt);
    if (check !== existing.hash) {
      return { ok: false, error: "Incorrect password for this username." };
    }
    return {
      ok: true,
      offlineFallback: true,
      user: { username: existing.username, displayName: existing.displayName },
    };
  }

  const salt = String(Date.now());
  const hash = await hashLocal(password, salt);
  records[key] = { username: key, displayName: cleanUser, salt, hash };
  try {
    window.localStorage.setItem(LOCAL_USERS_KEY, JSON.stringify(records));
  } catch {
    // Ignore storage error
  }
  return {
    ok: true,
    isNew: true,
    offlineFallback: true,
    user: { username: key, displayName: cleanUser },
  };
}

export async function cloudLogin(username: string, password: string): Promise<CloudAuthResult> {
  const cleanUser = username.trim();
  if (cleanUser.length < 2) {
    return { ok: false, error: "Enter a username (at least 2 characters)." };
  }
  if (password.length < 4) {
    return { ok: false, error: "Password must be at least 4 characters." };
  }

  if (typeof navigator !== "undefined" && !navigator.onLine) {
    return localOfflineAuth(cleanUser, password);
  }

  try {
    const res = await fetch("/api/auth", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username: cleanUser, password }),
    });
    const contentType = res.headers.get("content-type") ?? "";
    if (!contentType.includes("application/json")) {
      return localOfflineAuth(cleanUser, password);
    }
    const data = (await res.json()) as {
      ok?: boolean;
      user?: AuthUser;
      isNew?: boolean;
      error?: string;
    };
    if (!res.ok || !data.ok || !data.user) {
      return { ok: false, error: data.error ?? "Login failed." };
    }
    void localOfflineAuth(cleanUser, password);
    return { ok: true, user: data.user, isNew: data.isNew };
  } catch {
    return localOfflineAuth(cleanUser, password);
  }
}

export async function cloudCheckHealth(): Promise<CloudHealth | null> {
  if (typeof navigator !== "undefined" && !navigator.onLine) return null;
  try {
    const res = await fetch("/api/health", { cache: "no-store" });
    const ct = res.headers.get("content-type") ?? "";
    if (!res.ok || !ct.includes("application/json")) return null;
    const data = (await res.json()) as CloudHealth;
    return data?.ok ? data : null;
  } catch {
    return null;
  }
}

/** Fetches every trip owned by or joined by the authenticated user from Cloudflare D1. */
export async function cloudFetchMyTrips(
  hintIds: string[] = [],
  explicitUsername?: string
): Promise<Trip[] | null> {
  if (typeof navigator !== "undefined" && !navigator.onLine) return null;
  const headers = getAuthHeaders(explicitUsername);
  if (!headers["x-trekko-user"]) return null;
  try {
    const query =
      hintIds.length > 0 ? `?ids=${encodeURIComponent(hintIds.join(","))}` : "";
    const res = await fetch(`/api/trips${query}`, {
      cache: "no-store",
      headers,
    });
    const ct = res.headers.get("content-type") ?? "";
    if (!res.ok || !ct.includes("application/json")) return null;
    const data = (await res.json()) as { trips?: Trip[] };
    return Array.isArray(data.trips) ? data.trips : null;
  } catch {
    return null;
  }
}

export async function cloudFetchTripsByIds(ids: string[]): Promise<Trip[] | null> {
  if (ids.length === 0) return [];
  return cloudFetchMyTrips(ids);
}

export async function cloudCreateTrip(trip: Trip): Promise<CloudWriteResult> {
  if (typeof navigator !== "undefined" && !navigator.onLine) {
    return { ok: false, retriable: true };
  }
  try {
    const res = await fetch("/api/trips", {
      method: "POST",
      headers: getAuthHeaders(),
      body: JSON.stringify({ trip }),
    });
    const ct = res.headers.get("content-type") ?? "";
    if (!ct.includes("application/json")) {
      return { ok: false, retriable: false };
    }
    const data = (await res.json()) as { trip?: Trip; error?: string };
    if (!res.ok) {
      return {
        ok: false,
        retriable: res.status >= 500 || res.status === 429,
        forbidden: res.status === 403,
        error: data.error,
      };
    }
    return { ok: true, retriable: false, trip: data.trip ?? trip };
  } catch {
    return { ok: false, retriable: true };
  }
}

export async function cloudUpdateTrip(trip: Trip): Promise<CloudWriteResult> {
  if (typeof navigator !== "undefined" && !navigator.onLine) {
    return { ok: false, retriable: true };
  }
  try {
    const res = await fetch(`/api/trips/${encodeURIComponent(trip.id)}`, {
      method: "PUT",
      headers: getAuthHeaders(),
      body: JSON.stringify({ trip }),
    });
    const ct = res.headers.get("content-type") ?? "";
    if (!ct.includes("application/json")) {
      return { ok: false, retriable: false };
    }
    const data = (await res.json()) as { trip?: Trip; error?: string };
    if (!res.ok) {
      return {
        ok: false,
        retriable: res.status >= 500 || res.status === 429,
        conflict: res.status === 409,
        forbidden: res.status === 403,
        error: data.error,
      };
    }
    return { ok: true, retriable: false, trip: data.trip ?? trip };
  } catch {
    return { ok: false, retriable: true };
  }
}

export async function cloudDeleteTrip(tripId: string): Promise<CloudWriteResult> {
  if (typeof navigator !== "undefined" && !navigator.onLine) {
    return { ok: false, retriable: true };
  }
  try {
    const res = await fetch(`/api/trips/${encodeURIComponent(tripId)}`, {
      method: "DELETE",
      headers: getAuthHeaders(),
    });
    const ct = res.headers.get("content-type") ?? "";
    if (!ct.includes("application/json")) {
      return { ok: false, retriable: false };
    }
    const data = (await res.json().catch(() => ({}))) as { error?: string };
    if (!res.ok && res.status !== 404) {
      return {
        ok: false,
        retriable: res.status >= 500 || res.status === 429,
        forbidden: res.status === 403,
        error: data.error,
      };
    }
    return { ok: true, retriable: false };
  } catch {
    return { ok: false, retriable: true };
  }
}

export async function cloudSubmitExpenseAction(payload: {
  tripId: string;
  action: "create" | "update" | "delete" | "comment";
  expense?: TripExpense;
  expenseId?: string;
  expectedVersion?: number;
  commentText?: string;
}): Promise<CloudWriteResult> {
  if (typeof navigator !== "undefined" && !navigator.onLine) {
    return { ok: false, retriable: true };
  }
  try {
    const res = await fetch("/api/expenses", {
      method: "POST",
      headers: getAuthHeaders(),
      body: JSON.stringify(payload),
    });
    const ct = res.headers.get("content-type") ?? "";
    if (!ct.includes("application/json")) {
      return { ok: false, retriable: false };
    }
    const data = (await res.json()) as { trip?: Trip; error?: string };
    if (!res.ok) {
      return {
        ok: false,
        retriable: res.status >= 500 || res.status === 429,
        conflict: res.status === 409,
        forbidden: res.status === 403,
        error: data.error,
      };
    }
    return { ok: true, retriable: false, trip: data.trip };
  } catch {
    return { ok: false, retriable: true };
  }
}

export async function cloudSubmitSettlementAction(payload: {
  tripId: string;
  action: "record" | "confirm";
  settlement?: SettlementRecord;
  settlementId?: string;
}): Promise<CloudWriteResult> {
  if (typeof navigator !== "undefined" && !navigator.onLine) {
    return { ok: false, retriable: true };
  }
  try {
    const res = await fetch("/api/settlements", {
      method: "POST",
      headers: getAuthHeaders(),
      body: JSON.stringify(payload),
    });
    const ct = res.headers.get("content-type") ?? "";
    if (!ct.includes("application/json")) {
      return { ok: false, retriable: false };
    }
    const data = (await res.json()) as { trip?: Trip; error?: string };
    if (!res.ok) {
      return {
        ok: false,
        retriable: res.status >= 500 || res.status === 429,
        forbidden: res.status === 403,
        error: data.error,
      };
    }
    return { ok: true, retriable: false, trip: data.trip };
  } catch {
    return { ok: false, retriable: true };
  }
}

export interface CloudJoinResult {
  status: "joined" | "not_found" | "error" | "unavailable";
  trip?: Trip;
  alreadyMember?: boolean;
  error?: string;
}

export async function cloudJoinByCode(
  code: string,
  memberName: string,
  username?: string
): Promise<CloudJoinResult> {
  if (typeof navigator !== "undefined" && !navigator.onLine) {
    return { status: "unavailable" };
  }
  try {
    const res = await fetch("/api/trips/join", {
      method: "POST",
      headers: getAuthHeaders(username),
      body: JSON.stringify({ code, memberName, username }),
    });
    const contentType = res.headers.get("content-type") ?? "";
    if (res.status === 404) {
      return { status: contentType.includes("application/json") ? "not_found" : "unavailable" };
    }
    if (!res.ok) {
      if (!contentType.includes("application/json")) {
        return { status: "unavailable" };
      }
      const errData = (await res.json().catch(() => ({}))) as { error?: string };
      return { status: "error", error: errData.error };
    }
    const data = (await res.json()) as { trip?: Trip; alreadyMember?: boolean };
    if (!data.trip) return { status: "error" };
    return {
      status: "joined",
      trip: data.trip,
      alreadyMember: data.alreadyMember,
    };
  } catch {
    return { status: "unavailable" };
  }
}
