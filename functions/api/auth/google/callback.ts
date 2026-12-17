import {
  ensureSchema,
  issueSessionToken,
  sessionCookieHeader,
  timingSafeEqualHex,
  type PagesContext,
} from "../../_db";
import {
  googleConfig,
  googleNow,
  GOOGLE_FLOW_KEY,
  readGoogleFlow,
  signInReturn,
} from "../_google";

interface GoogleProfile {
  sub?: string;
  name?: string;
}

export async function onRequestGet(context: PagesContext): Promise<Response> {
  const { request, env } = context;
  const params = new URL(request.url).searchParams;
  const state = params.get("state") ?? "";
  const cookie = readGoogleFlow(request);
  const matchesCookie = !!cookie && timingSafeEqualHex(cookie.state, state);
  if (!GOOGLE_FLOW_KEY.test(state)) return signInReturn(request, "expired");
  const config = googleConfig(context);
  if (!config) return signInReturn(request, "unavailable");

  let join = matchesCookie ? cookie.join : undefined;
  let failure: "provider" | "profile" | "storage" = "storage";

  try {
    const handoff = matchesCookie
      ? null
      : await env.DB.prepare(
          "SELECT verifier, join_code FROM google_signin_flows WHERE state = ? AND expires_at > ? AND username IS NULL"
        )
          .bind(state, googleNow())
          .first<{ verifier: string; join_code?: string }>();
    const verifier = matchesCookie ? cookie.verifier : handoff?.verifier;
    if (!verifier) return signInReturn(request, "expired");
    join ??= handoff?.join_code;

    if (params.get("error") === "access_denied")
      return signInReturn(request, "cancelled", join);
    const code = params.get("code");
    if (!code) return signInReturn(request, "provider", join);
    failure = "provider";
    const exchange = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      redirect: "error",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "authorization_code",
        code,
        code_verifier: verifier,
        client_id: config.id,
        client_secret: config.secret,
        redirect_uri: config.redirectUri,
      }),
    });
    if (!exchange.ok) return signInReturn(request, failure, join);
    const { access_token: accessToken } = (await exchange.json()) as {
      access_token?: string;
    };
    if (typeof accessToken !== "string" || !accessToken)
      return signInReturn(request, failure, join);

    // Fetch the identity directly from Google's authenticated OIDC endpoint.
    // Google sub is stable even if the account's name or email changes.
    failure = "profile";
    const profileResponse = await fetch(
      "https://openidconnect.googleapis.com/v1/userinfo",
      {
        redirect: "error",
        headers: { Authorization: `Bearer ${accessToken}` },
      }
    );
    if (!profileResponse.ok) return signInReturn(request, failure, join);
    const profile = (await profileResponse.json()) as GoogleProfile;
    if (
      typeof profile.sub !== "string" ||
      !profile.sub ||
      profile.sub.length > 255
    ) {
      return signInReturn(request, failure, join);
    }

    failure = "storage";
    await ensureSchema(env.DB);
    // The unique subject keeps concurrent callbacks tied to the same workspace.
    const created = await env.DB.prepare(
      "INSERT INTO google_accounts (subject, username) VALUES (?, ?) ON CONFLICT(subject) DO NOTHING"
    )
      .bind(profile.sub, `google-${crypto.randomUUID()}`)
      .run();
    if (!created.success) return signInReturn(request, failure, join);
    const account = await env.DB.prepare(
      "SELECT username FROM google_accounts WHERE subject = ?"
    )
      .bind(profile.sub)
      .first<{ username: string }>();
    if (!account) return signInReturn(request, failure, join);

    const displayName =
      typeof profile.name === "string"
        ? profile.name.trim().slice(0, 80) || "Traveler"
        : "Traveler";
    const user = await env.DB.prepare(
      "INSERT INTO users (username, display_name, salt, password_hash, created_at) VALUES (?, ?, '', '', ?) ON CONFLICT(username) DO UPDATE SET display_name = excluded.display_name"
    )
      .bind(account.username, displayName, new Date().toISOString())
      .run();
    if (!user.success) return signInReturn(request, failure, join);

    // A second browser may finish consent with or without sharing cookies.
    // Leave the result claimable by the original window for this flow's TTL.
    const completed = await env.DB.prepare(
      "UPDATE google_signin_flows SET username = ?, display_name = ? WHERE state = ? AND expires_at > ? AND username IS NULL"
    )
      .bind(account.username, displayName, state, googleNow())
      .run();
    if (!completed.success) return signInReturn(request, "storage", join);
    if (!matchesCookie) return signInReturn(request, "handoff");

    const token = await issueSessionToken(
      env.DB,
      account.username,
      displayName,
      env
    );
    return signInReturn(
      request,
      "ok",
      join,
      sessionCookieHeader(token, request)
    );
  } catch {
    return signInReturn(request, failure, join);
  }
}
