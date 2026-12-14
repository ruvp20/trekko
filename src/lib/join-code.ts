import type { Trip } from "@/types/trip";

export const SHARED_DIRECTORY_KEY = "trekko-shared-trips-v1";
export const SYNC_CHANNEL_NAME = "trekko-sync-v1";

const ALPHA_CHARS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
const NUM_CHARS = "0123456789";
const NUMCHAR_ALPHABET = `${ALPHA_CHARS}${NUM_CHARS}`;

function secureRandInt(max: number): number {
  if (max <= 1) return 0;
  if (typeof crypto !== "undefined" && crypto.getRandomValues) {
    const range = 0x1_0000_0000;
    const limit = range - (range % max);
    const buf = new Uint32Array(1);
    while (true) {
      crypto.getRandomValues(buf);
      if (buf[0] < limit) return buf[0] % max;
    }
  }
  return Math.floor(Math.random() * max);
}

function randomMixedNumChar(): string {
  // Draw uniformly across all 36 numchar symbols (A-Z, 0-9), rejecting pure-alpha or pure-numeric outputs.
  for (let i = 0; i < 16; i += 1) {
    let out = "";
    for (let j = 0; j < 6; j += 1) {
      out += NUMCHAR_ALPHABET[secureRandInt(NUMCHAR_ALPHABET.length)];
    }
    if (/[A-Z]/.test(out) && /[0-9]/.test(out)) return out;
  }
  const chars = [
    ALPHA_CHARS[secureRandInt(ALPHA_CHARS.length)],
    NUM_CHARS[secureRandInt(NUM_CHARS.length)],
    NUMCHAR_ALPHABET[secureRandInt(NUMCHAR_ALPHABET.length)],
    NUMCHAR_ALPHABET[secureRandInt(NUMCHAR_ALPHABET.length)],
    NUMCHAR_ALPHABET[secureRandInt(NUMCHAR_ALPHABET.length)],
    NUMCHAR_ALPHABET[secureRandInt(NUMCHAR_ALPHABET.length)],
  ];
  for (let i = chars.length - 1; i > 0; i -= 1) {
    const j = secureRandInt(i + 1);
    const tmp = chars[i];
    chars[i] = chars[j];
    chars[j] = tmp;
  }
  return chars.join("");
}

/**
 * Generates a randomized 6-character alphanumeric (`0-9`, `A-Z`) invite code
 * guaranteed to contain both digits and uppercase letters (e.g. `K704P9`).
 */
export function generateJoinCode(existingCodes: Iterable<string> = []): string {
  const taken = new Set(Array.from(existingCodes, (c) => normalizeJoinCode(c)));
  for (let attempt = 0; attempt < 64; attempt += 1) {
    const code = randomMixedNumChar();
    if (!taken.has(code)) return code;
  }
  return randomMixedNumChar();
}

export function normalizeJoinCode(raw: string): string {
  return raw.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 6);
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
    dir[normalizeJoinCode(trip.joinCode)] = trip;
    window.localStorage.setItem(SHARED_DIRECTORY_KEY, JSON.stringify(dir));
  } catch {
    // Ignore storage quota errors
  }
}

export function removeTripFromDirectory(joinCode: string): void {
  try {
    const dir = readSharedDirectory();
    const norm = normalizeJoinCode(joinCode);
    if (norm in dir) {
      delete dir[norm];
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
  url.searchParams.set("join", normalizeJoinCode(trip.joinCode));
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
    if (
      parsed &&
      normalizeJoinCode(parsed.joinCode) === code &&
      parsed.name &&
      Array.isArray(parsed.days)
    ) {
      return { code, trip: parsed };
    }
  } catch {
    // Ignore malformed invite payload
  }
  return { code };
}
