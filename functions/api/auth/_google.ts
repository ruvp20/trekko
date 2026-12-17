import { type PagesContext } from "../_db";

const CALLBACK = "/api/auth/google/callback";
const MAX_AGE = 600;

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
  age = MAX_AGE
) {
  const secure = new URL(request.url).protocol === "https:" ? "; Secure" : "";
  return `${flowCookieName(request)}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${age}${secure}`;
}

export interface GoogleFlow {
  state: string;
  verifier: string;
  join?: string;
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
      !/^[a-f0-9]{64}$/.test(flow.state) ||
      !/^[a-f0-9]{64}$/.test(flow.verifier)
    )
      return null;
    return flow;
  } catch {
    return null;
  }
}

export function signInReturn(
  request: Request,
  result: "ok" | "cancelled" | "failed" | "unavailable",
  join?: string,
  sessionCookie?: string
) {
  const params = new URLSearchParams({ google: result });
  if (join && /^[A-Z0-9]{6}$/.test(join)) params.set("join", join);
  const headers = new Headers({
    Location: `/?${params}`,
    "Cache-Control": "no-store",
    "Referrer-Policy": "no-referrer",
    "Set-Cookie": googleFlowCookie(request, "", 0),
  });
  if (sessionCookie) headers.append("Set-Cookie", sessionCookie);
  return new Response(null, { status: 303, headers });
}
