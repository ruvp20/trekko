import type {
  ExpenseReceiptAttachment,
  SettlementRecord,
  Trip,
  TripExpense,
} from "@/types/trip";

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
  token?: string;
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
  unauthorized?: boolean;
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

export function readStoredAuthSession(): {
  username?: string;
  displayName?: string;
  mode?: "account" | "local";
  token?: string;
} | null {
  try {
    const raw = window.localStorage.getItem(AUTH_STORAGE_KEY);
    if (!raw) return null;
    return JSON.parse(raw) as {
      username?: string;
      displayName?: string;
      mode?: "account" | "local";
      token?: string;
    };
  } catch {
    return null;
  }
}

export function getAuthHeaders(explicitToken?: string): Record<string, string> {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  const token = explicitToken ?? readStoredAuthSession()?.token;
  if (token && token.trim()) {
    headers.Authorization = `Bearer ${token.trim()}`;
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
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username: cleanUser, password }),
    });
    const contentType = res.headers.get("content-type") ?? "";
    if (!contentType.includes("application/json")) {
      return localOfflineAuth(cleanUser, password);
    }
    const data = (await res.json()) as {
      ok?: boolean;
      token?: string;
      user?: AuthUser;
      isNew?: boolean;
      error?: string;
    };
    if (!res.ok || !data.ok || !data.user) {
      return { ok: false, error: data.error ?? "Login failed." };
    }
    void localOfflineAuth(cleanUser, password);
    return {
      ok: true,
      user: { ...data.user, token: data.token },
      isNew: data.isNew,
    };
  } catch {
    return localOfflineAuth(cleanUser, password);
  }
}

export async function cloudLogout(): Promise<void> {
  try {
    await fetch("/api/auth", { method: "DELETE", credentials: "same-origin" });
  } catch {
    // Ignore network error on logout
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

export async function cloudFetchMyTrips(
  hintIds: string[] = [],
  explicitToken?: string
): Promise<{ trips: Trip[] | null; unauthorized?: boolean }> {
  if (typeof navigator !== "undefined" && !navigator.onLine) return { trips: null };
  const session = readStoredAuthSession();
  if (!explicitToken && session?.mode === "local") return { trips: null };

  const headers = getAuthHeaders(explicitToken);
  if (!headers.Authorization) {
    // Fallback to HttpOnly cookie session if present
    delete headers.Authorization;
  }
  try {
    const query =
      hintIds.length > 0 ? `?ids=${encodeURIComponent(hintIds.join(","))}` : "";
    const res = await fetch(`/api/trips${query}`, {
      cache: "no-store",
      credentials: "same-origin",
      headers,
    });
    if (res.status === 401) {
      return { trips: null, unauthorized: true };
    }
    const ct = res.headers.get("content-type") ?? "";
    if (!res.ok || !ct.includes("application/json")) return { trips: null };
    const data = (await res.json()) as { trips?: Trip[] };
    return { trips: Array.isArray(data.trips) ? data.trips : null };
  } catch {
    return { trips: null };
  }
}

export async function cloudCreateTrip(trip: Trip): Promise<CloudWriteResult> {
  if (typeof navigator !== "undefined" && !navigator.onLine) {
    return { ok: false, retriable: true };
  }
  try {
    const res = await fetch("/api/trips", {
      method: "POST",
      credentials: "same-origin",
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
        unauthorized: res.status === 401,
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
      credentials: "same-origin",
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
        unauthorized: res.status === 401,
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
      credentials: "same-origin",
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
        unauthorized: res.status === 401,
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
  action:
    | "create"
    | "update"
    | "delete"
    | "comment"
    | "edit_comment"
    | "delete_comment"
    | "open_dispute"
    | "resolve_dispute";
  expense?: TripExpense;
  expenseId?: string;
  expectedVersion?: number;
  commentId?: string;
  commentText?: string;
  disputeId?: string;
  disputeReason?: string;
  resolutionNote?: string;
}): Promise<CloudWriteResult> {
  if (typeof navigator !== "undefined" && !navigator.onLine) {
    return { ok: false, retriable: true };
  }
  try {
    const res = await fetch("/api/expenses", {
      method: "POST",
      credentials: "same-origin",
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
        unauthorized: res.status === 401,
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
  action: "record" | "confirm" | "reject" | "cancel" | "reverse";
  settlement?: SettlementRecord;
  settlementId?: string;
  reason?: string;
}): Promise<CloudWriteResult> {
  if (typeof navigator !== "undefined" && !navigator.onLine) {
    return { ok: false, retriable: true };
  }
  try {
    const res = await fetch("/api/settlements", {
      method: "POST",
      credentials: "same-origin",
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
        unauthorized: res.status === 401,
        forbidden: res.status === 403,
        error: data.error,
      };
    }
    return { ok: true, retriable: false, trip: data.trip };
  } catch {
    return { ok: false, retriable: true };
  }
}

export async function cloudSubmitNotificationAction(payload: {
  tripId: string;
  action: "mark_read" | "send_reminder";
  fromMemberId?: string;
  toMemberId?: string;
  amountMinor?: number;
}): Promise<CloudWriteResult> {
  if (typeof navigator !== "undefined" && !navigator.onLine) {
    return { ok: false, retriable: true };
  }
  try {
    const res = await fetch("/api/notifications", {
      method: "POST",
      credentials: "same-origin",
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
        retriable: res.status >= 500,
        unauthorized: res.status === 401,
        forbidden: res.status === 403,
        error: data.error,
      };
    }
    return { ok: true, retriable: false, trip: data.trip };
  } catch {
    return { ok: false, retriable: true };
  }
}

export async function cloudFetchExpenseReceipt(
  tripId: string,
  expenseId: string
): Promise<ExpenseReceiptAttachment | null> {
  if (typeof navigator !== "undefined" && !navigator.onLine) return null;
  try {
    const res = await fetch(
      `/api/expenses?tripId=${encodeURIComponent(tripId)}&receiptExpenseId=${encodeURIComponent(expenseId)}`,
      { credentials: "same-origin", headers: getAuthHeaders() }
    );
    if (!res.ok) return null;
    const data = (await res.json()) as { receipt?: ExpenseReceiptAttachment };
    return data.receipt ?? null;
  } catch {
    return null;
  }
}

export async function cloudFetchSettlementProof(
  tripId: string,
  settlementId: string
): Promise<string | null> {
  if (typeof navigator !== "undefined" && !navigator.onLine) return null;
  try {
    const res = await fetch(
      `/api/settlements?tripId=${encodeURIComponent(tripId)}&proofSettlementId=${encodeURIComponent(settlementId)}`,
      { credentials: "same-origin", headers: getAuthHeaders() }
    );
    if (!res.ok) return null;
    const data = (await res.json()) as { proofDataUrl?: string };
    return data.proofDataUrl ?? null;
  } catch {
    return null;
  }
}

export interface CloudJoinResult {
  status: "joined" | "not_found" | "error" | "unavailable" | "unauthorized";
  trip?: Trip;
  alreadyMember?: boolean;
  error?: string;
}

export async function cloudJoinByCode(
  code: string,
  memberName: string
): Promise<CloudJoinResult> {
  if (typeof navigator !== "undefined" && !navigator.onLine) {
    return { status: "unavailable" };
  }
  try {
    const res = await fetch("/api/trips/join", {
      method: "POST",
      credentials: "same-origin",
      headers: getAuthHeaders(),
      body: JSON.stringify({ code, memberName }),
    });
    const contentType = res.headers.get("content-type") ?? "";
    if (res.status === 401) {
      return { status: "unauthorized", error: "Please log in first to join cloud trips." };
    }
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
