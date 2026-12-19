import { toHex, type D1Database, type PagesContext } from "../_db";

const CALLBACK = "/api/auth/google/callback";
export const GOOGLE_FLOW_MAX_AGE = 600;
export const GOOGLE_FLOW_KEY = /^[a-f0-9]{64}$/;
export const googleNow = () => Math.floor(Date.now() / 1000);

export async function hashGoogleProof(proof: string) {
  return toHex(
    await crypto.subtle.digest("SHA-256", new TextEncoder().encode(proof))
  );
}

export function googleNonce(verifier: string) {
  return hashGoogleProof(`trekko-google-oidc:${verifier}`);
}

export function googleConfig({ request, env }: PagesContext) {
  const origin = new URL(request.url);
  const secure = origin.protocol === "https:";
  if (!secure && !["localhost", "127.0.0.1", "[::1]"].includes(origin.hostname))
    return null;
  const id = env.GOOGLE_CLIENT_ID?.trim();
  const secret = env.GOOGLE_CLIENT_SECRET?.trim();
  if (!id || !secret || !env.DB) return null;
  return { id, secret, redirectUri: new URL(CALLBACK, origin).href };
}

function flowCookieName(request: Request) {
  return new URL(request.url).protocol === "https:"
    ? "__Host-trekko_google"
    : "trekko_google";
}

export function googleFlowCookie(
  request: Request,
  value: string,
  age = GOOGLE_FLOW_MAX_AGE
) {
  const secure = new URL(request.url).protocol === "https:" ? "; Secure" : "";
  return `${flowCookieName(request)}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${age}${secure}`;
}

export interface GoogleFlow {
  state: string;
  verifier: string;
  join?: string;
  handoff?: boolean;
}

export function readGoogleFlow(request: Request): GoogleFlow | null {
  const name = flowCookieName(request);
  const prefix = `${name}=`;
  const cookie = request.headers
    .get("Cookie")
    ?.split(";")
    .map((part) => part.trim())
    .find((part) => part.startsWith(prefix));
  if (!cookie) return null;
  try {
    const flow = JSON.parse(
      decodeURIComponent(cookie.slice(prefix.length))
    ) as GoogleFlow;
    if (
      !GOOGLE_FLOW_KEY.test(flow.state) ||
      !GOOGLE_FLOW_KEY.test(flow.verifier)
    )
      return null;
    return flow;
  } catch {
    return null;
  }
}

export type GoogleSignInResult =
  | "ok"
  | "cancelled"
  | "unavailable"
  | "handoff"
  | "expired"
  | "provider"
  | "configuration"
  | "grant"
  | "callback"
  | "browser"
  | "account"
  | "profile"
  | "storage";

export async function recordGoogleOutcome(
  db: D1Database,
  state: string,
  stage: GoogleSignInResult | "callback_received" | "token_received",
  detail?: string
) {
  try {
    await db
      .prepare(
        "INSERT INTO google_signin_outcomes (state, stage, detail, recorded_at) SELECT state, ?, ?, ? FROM google_signin_flows WHERE state = ? ON CONFLICT(state) DO UPDATE SET stage = excluded.stage, detail = excluded.detail, recorded_at = excluded.recorded_at"
      )
      .bind(stage, detail ?? null, googleNow(), state)
      .run();
  } catch {
    // An unavailable diagnostic table must not interrupt sign-in.
  }
}

export function signInReturn(
  request: Request,
  result: GoogleSignInResult,
  join?: string,
  sessionCookie?: string,
  diagnostic?: string
) {
  const params = new URLSearchParams({ google: result });
  if (join && /^[A-Z0-9]{6}$/.test(join)) params.set("join", join);
  const headers = new Headers({
    Location: `/?${params}`,
    "Cache-Control": "no-store",
    "Referrer-Policy": "no-referrer",
    "Set-Cookie": googleFlowCookie(request, "", 0),
  });
  if (diagnostic) headers.set("X-Trekko-OAuth-Result", diagnostic);
  if (sessionCookie) headers.append("Set-Cookie", sessionCookie);
  return new Response(null, { status: 303, headers });
}
