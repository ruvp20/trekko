import type { Trip } from "@/types/trip";

export const SHARED_DIRECTORY_KEY = "trekko-shared-trips-v1";
export const SYNC_CHANNEL_NAME = "trekko-sync-v1";

/**
 * Generates a unique randomized 6-digit numeric invite code (100000–999999).
 */
export function generateJoinCode(existingCodes: Iterable<string> = []): string {
  const taken = new Set(existingCodes);
  for (let attempt = 0; attempt < 30; attempt += 1) {
    let num: number;
    if (typeof crypto !== "undefined" && crypto.getRandomValues) {
      const buf = new Uint32Array(1);
      crypto.getRandomValues(buf);
      num = 100000 + (buf[0] % 900000);
    } else {
      num = 100000 + Math.floor(Math.random() * 900000);
    }
    const code = String(num);
    if (!taken.has(code)) return code;
  }
  return String(100000 + (Date.now() % 900000));
}

export function normalizeJoinCode(raw: string): string {
  return raw.replace(/\D/g, "").slice(0, 6);
}

export function readSharedDirectory(): Record<string, Trip> {
  try {
    const raw = window.localStorage.getItem(SHARED_DIRECTORY_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, Trip>;
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

export function publishTripToDirectory(trip: Trip): void {
  try {
    const dir = readSharedDirectory();
    dir[trip.joinCode] = trip;
    window.localStorage.setItem(SHARED_DIRECTORY_KEY, JSON.stringify(dir));
  } catch {
    // Ignore storage quota errors
  }
}

export function removeTripFromDirectory(joinCode: string): void {
  try {
    const dir = readSharedDirectory();
    if (joinCode in dir) {
      delete dir[joinCode];
      window.localStorage.setItem(SHARED_DIRECTORY_KEY, JSON.stringify(dir));
    }
  } catch {
    // Ignore storage errors
  }
}

export function findTripInDirectory(code: string): Trip | null {
  const clean = normalizeJoinCode(code);
  if (clean.length !== 6) return null;
  const dir = readSharedDirectory();
  return dir[clean] ?? null;
}

export function encodeInviteLink(trip: Trip): string {
  const url = new URL(window.location.href);
  url.search = "";
  url.hash = "";
  url.searchParams.set("join", trip.joinCode);
  try {
    const shareableTrip: Trip = { ...trip, heroImage: undefined };
    const bytes = new TextEncoder().encode(JSON.stringify(shareableTrip));
    let bin = "";
    for (let i = 0; i < bytes.length; i += 1) {
      bin += String.fromCharCode(bytes[i]);
    }
    const b64 = btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
    if (b64.length <= 3500) {
      url.searchParams.set("d", b64);
    }
  } catch {
    // Keep ?join=CODE even if encoding fails
  }
  return url.toString();
}

export function decodeInviteFromUrl(search: string): { code: string; trip?: Trip } | null {
  const params = new URLSearchParams(search);
  const rawCode = params.get("join");
  if (!rawCode) return null;
  const code = normalizeJoinCode(rawCode);
  if (code.length !== 6) return null;

  const encoded = params.get("d");
  if (!encoded) return { code };

  try {
    const pad = encoded.length % 4 === 0 ? "" : "=".repeat(4 - (encoded.length % 4));
    const b64 = encoded.replace(/-/g, "+").replace(/_/g, "/") + pad;
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i += 1) {
      bytes[i] = bin.charCodeAt(i);
    }
    const json = new TextDecoder().decode(bytes);
    const parsed = JSON.parse(json) as Trip;
    if (parsed && parsed.joinCode === code && parsed.name && Array.isArray(parsed.days)) {
      return { code, trip: parsed };
    }
  } catch {
    // Ignore malformed invite payload
  }
  return { code };
}
