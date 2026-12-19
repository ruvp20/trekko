import {
  ensureSchema,
  issueSessionToken,
  sessionCookieHeader,
  timingSafeEqualHex,
  type PagesContext,
} from "../../_db";
import {
  googleConfig,
  googleNonce,
  googleNow,
  GOOGLE_FLOW_KEY,
  readGoogleFlow,
  recordGoogleOutcome,
  signInReturn,
  type GoogleSignInResult,
} from "../_google";

interface GoogleProfile {
  sub: string;
  name?: unknown;
}

// The input comes only from Google's HTTPS token endpoints. Redirects are
// disabled, and the callback never accepts ID tokens supplied by the browser.
function profileFromToken(
  token: string,
  clientId: string,
  nonce: string
): GoogleProfile | null {
  const parts = token.split(".");
  if (
    parts.length !== 3 ||
    parts.some((part) => !/^[a-zA-Z0-9_-]+$/.test(part))
  )
    return null;
  try {
    const payload = atob(parts[1].replace(/-/g, "+").replace(/_/g, "/"));
    const claims = JSON.parse(
      new TextDecoder().decode(
        Uint8Array.from(payload, (character) => character.charCodeAt(0))
      )
    );
    const now = googleNow();
    if (
      (claims.iss !== "https://accounts.google.com" &&
        claims.iss !== "accounts.google.com") ||
      claims.aud !== clientId ||
      (claims.azp !== undefined && claims.azp !== clientId) ||
      typeof claims.exp !== "number" ||
      claims.exp <= now ||
      typeof claims.iat !== "number" ||
      claims.iat > now + 60 ||
      typeof claims.nonce !== "string" ||
      !timingSafeEqualHex(claims.nonce, nonce) ||
      typeof claims.sub !== "string" ||
      !claims.sub ||
      claims.sub.length > 255
    )
      return null;
    return { sub: claims.sub, name: claims.name };
  } catch {
    return null;
  }
}

interface SignInFlow {
  verifier: string;
  join_code: string | null;
  username: string | null;
  display_name: string | null;
}

function exchangeFailure(error: unknown): GoogleSignInResult {
  switch (error) {
    case "invalid_client":
    case "unauthorized_client":
    case "redirect_uri_mismatch":
      return "configuration";
    case "invalid_grant":
      return "grant";
    case "disallowed_useragent":
      return "browser";
    case "org_internal":
    case "admin_policy_enforced":
      return "account";
    default:
      return "provider";
  }
}

const tokenEndpoints = [
  "https://oauth2.googleapis.com/token",
  "https://accounts.google.com/o/oauth2/token",
];

type TokenResponse = {
  id_token?: string;
  error?: string;
  error_description?: string;
};

function grantFailureDetail(description: unknown): string | undefined {
  if (typeof description !== "string") return;
  if (/code[ _-]verifier|pkce/i.test(description)) return "verifier";
  if (/already.{0,12}(?:redeemed|used)/i.test(description)) return "used";
  if (/expir/i.test(description)) return "expired";
  if (/redirect[ _-]uri/i.test(description)) return "redirect";
  if (/malformed/i.test(description)) return "malformed";
}

async function exchangeCode(body: URLSearchParams): Promise<{
  accepted?: true;
  idToken?: string;
  error?: string;
  diagnostic: string;
}> {
  const attempts: string[] = [];
  for (const endpoint of tokenEndpoints) {
    try {
      const response = await fetch(endpoint, {
        method: "POST",
        redirect: "manual",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded",
          Accept: "application/json",
        },
        body: body.toString(),
      });
      const decoded = (await response
        .json()
        .catch(() => null)) as TokenResponse | null;
      const error =
        typeof decoded?.error === "string" &&
        /^[a-z_]{3,40}$/.test(decoded.error)
          ? decoded.error
          : undefined;
      const detail =
        error === "invalid_grant"
          ? grantFailureDetail(decoded?.error_description)
          : undefined;
      attempts.push([response.status, error, detail].filter(Boolean).join("-"));
      if (response.ok) {
        return {
          accepted: true,
          idToken:
            typeof decoded?.id_token === "string"
              ? decoded.id_token
              : undefined,
          diagnostic: attempts.join(","),
        };
      }
      // An OAuth rejection is definitive. Try Google's alternate endpoint only
      // if the connection or the provider itself failed to return an OAuth answer.
      if (error && response.status < 500)
        return { error, diagnostic: attempts.join(",") };
    } catch {
      attempts.push("connection");
    }
  }
  return { diagnostic: attempts.join(",") };
}

export async function onRequestGet(context: PagesContext): Promise<Response> {
  const { request, env } = context;
  // An authorization code is single-use. A speculative browser request must
  // never redeem it ahead of the actual return navigation.
  if (
    /\b(?:prefetch|prerender)\b/i.test(
      [request.headers.get("Sec-Purpose"), request.headers.get("Purpose")].join(
        " "
      )
    )
  ) {
    return new Response(null, {
      status: 204,
      headers: { "Cache-Control": "no-store" },
    });
  }
  const params = new URL(request.url).searchParams;
  const state = params.get("state") ?? "";
  const cookie = readGoogleFlow(request);
  const matchesCookie = !!cookie && timingSafeEqualHex(cookie.state, state);
  if (!GOOGLE_FLOW_KEY.test(state)) return signInReturn(request, "expired");
  const config = googleConfig(context);
  if (!config) return signInReturn(request, "unavailable");

  let join = matchesCookie ? cookie.join : undefined;
  let failure: GoogleSignInResult = "storage";

  const returnWithOutcome = async (
    stage: GoogleSignInResult,
    detail?: string
  ) => {
    await recordGoogleOutcome(env.DB, state, stage, detail);
    return signInReturn(request, stage, join, undefined, detail);
  };

  const findFlow = async () =>
    env.DB.prepare(
      "SELECT verifier, join_code, username, display_name FROM google_signin_flows WHERE state = ? AND expires_at > ?"
    )
      .bind(state, googleNow())
      .first<SignInFlow>();

  const finish = async (username: string, name: string) => {
    if (!matchesCookie || cookie.handoff) return signInReturn(request, "handoff");
    const token = await issueSessionToken(env.DB, username, name, env);
    return signInReturn(
      request,
      "ok",
      join,
      sessionCookieHeader(token, request)
    );
  };

  try {
    // Old links started by GET may predate the handoff table in a fresh database.
    const flow = await findFlow().catch((error: unknown) => {
      if (matchesCookie) return null;
      throw error;
    });
    join ??= flow?.join_code ?? undefined;
    if (flow?.username && flow.display_name)
      return await finish(flow.username, flow.display_name);

    const verifier =
      flow?.verifier ?? (matchesCookie ? cookie.verifier : undefined);
    if (!verifier) return await returnWithOutcome("expired");

    await recordGoogleOutcome(env.DB, state, "callback_received");

    const callbackError = params.get("error");
    if (callbackError === "access_denied")
      return await returnWithOutcome("cancelled");
    if (callbackError) {
      const reason = exchangeFailure(callbackError);
      return await returnWithOutcome(
        reason === "provider" ? "callback" : reason
      );
    }
    const code = params.get("code");
    if (!code) return await returnWithOutcome("callback");

    failure = "provider";
    const exchange = await exchangeCode(
      new URLSearchParams({
        grant_type: "authorization_code",
        code,
        code_verifier: verifier,
        client_id: config.id,
        client_secret: config.secret,
        redirect_uri: config.redirectUri,
      })
    );
    if (!exchange.accepted) {
      const reason = exchangeFailure(exchange.error);
      if (reason === "grant" && flow) {
        // Android browser handoffs can repeat the callback. If another request
        // redeemed the code first, reuse its completed result rather than fail.
        for (let attempt = 0; attempt < 3; attempt += 1) {
          const completed = await findFlow();
          if (completed?.username && completed.display_name) {
            return await finish(completed.username, completed.display_name);
          }
          if (attempt < 2)
            await new Promise((resolve) => setTimeout(resolve, 160));
        }
      }
      return await returnWithOutcome(reason, exchange.diagnostic);
    }
    await recordGoogleOutcome(
      env.DB,
      state,
      "token_received",
      exchange.diagnostic
    );

    failure = "profile";
    if (!exchange.idToken)
      return await returnWithOutcome(failure, "missing_id_token");
    const profile = profileFromToken(
      exchange.idToken,
      config.id,
      await googleNonce(verifier)
    );
    if (!profile) return await returnWithOutcome(failure, "invalid_id_token");

    failure = "storage";
    await ensureSchema(env.DB);
    // The unique subject keeps concurrent callbacks tied to the same workspace.
    const created = await env.DB.prepare(
      "INSERT INTO google_accounts (subject, username) VALUES (?, ?) ON CONFLICT(subject) DO NOTHING"
    )
      .bind(profile.sub, `google-${crypto.randomUUID()}`)
      .run();
    if (!created.success) return await returnWithOutcome(failure);
    const account = await env.DB.prepare(
      "SELECT username FROM google_accounts WHERE subject = ?"
    )
      .bind(profile.sub)
      .first<{ username: string }>();
    if (!account) return await returnWithOutcome(failure);

    const displayName =
      typeof profile.name === "string"
        ? profile.name.trim().slice(0, 80) || "Traveler"
        : "Traveler";
    const user = await env.DB.prepare(
      "INSERT INTO users (username, display_name, salt, password_hash, created_at) VALUES (?, ?, '', '', ?) ON CONFLICT(username) DO UPDATE SET display_name = excluded.display_name"
    )
      .bind(account.username, displayName, new Date().toISOString())
      .run();
    if (!user.success) return await returnWithOutcome(failure);

    // A second browser may finish consent with or without sharing cookies.
    // Leave the result claimable by the original window for this flow's TTL.
    const completed = await env.DB.prepare(
      "UPDATE google_signin_flows SET username = ?, display_name = ? WHERE state = ? AND expires_at > ? AND username IS NULL"
    )
      .bind(account.username, displayName, state, googleNow())
      .run();
    if (!completed.success) return await returnWithOutcome("storage");
    await recordGoogleOutcome(env.DB, state, "ok");
    return await finish(account.username, displayName);
  } catch {
    return await returnWithOutcome(failure);
  }
}
