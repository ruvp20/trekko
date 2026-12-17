import {
  ensureSchema,
  issueSessionToken,
  sessionCookieHeader,
  timingSafeEqualHex,
  type PagesContext,
} from "../../_db";
import { googleConfig, readGoogleFlow, signInReturn } from "../_google";

interface GoogleProfile {
  sub?: string;
  name?: string;
}

export async function onRequestGet(context: PagesContext): Promise<Response> {
  const { request, env } = context;
  const flow = readGoogleFlow(request);
  const params = new URL(request.url).searchParams;
  if (!flow || !timingSafeEqualHex(flow.state, params.get("state") ?? "")) {
    return signInReturn(request, "failed");
  }

  if (params.get("error") === "access_denied")
    return signInReturn(request, "cancelled", flow.join);
  const code = params.get("code");
  const config = googleConfig(context);
  if (!config) return signInReturn(request, "unavailable", flow.join);
  if (!code) return signInReturn(request, "failed", flow.join);

  try {
    const exchange = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      redirect: "error",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "authorization_code",
        code,
        code_verifier: flow.verifier,
        client_id: config.id,
        client_secret: config.secret,
        redirect_uri: config.redirectUri,
      }),
    });
    if (!exchange.ok) return signInReturn(request, "failed", flow.join);
    const { access_token: accessToken } = (await exchange.json()) as {
      access_token?: string;
    };
    if (typeof accessToken !== "string" || !accessToken)
      return signInReturn(request, "failed", flow.join);

    // Fetch the identity directly from Google's authenticated OIDC endpoint.
    // Google sub is stable even if the account's name or email changes.
    const profileResponse = await fetch(
      "https://openidconnect.googleapis.com/v1/userinfo",
      {
        redirect: "error",
        headers: { Authorization: `Bearer ${accessToken}` },
      }
    );
    if (!profileResponse.ok) return signInReturn(request, "failed", flow.join);
    const profile = (await profileResponse.json()) as GoogleProfile;
    if (
      typeof profile.sub !== "string" ||
      !profile.sub ||
      profile.sub.length > 255
    ) {
      return signInReturn(request, "failed", flow.join);
    }

    await ensureSchema(env.DB);
    // The unique subject keeps concurrent callbacks tied to the same workspace.
    const created = await env.DB.prepare(
      "INSERT INTO google_accounts (subject, username) VALUES (?, ?) ON CONFLICT(subject) DO NOTHING"
    )
      .bind(profile.sub, `google-${crypto.randomUUID()}`)
      .run();
    if (!created.success) return signInReturn(request, "failed", flow.join);
    const account = await env.DB.prepare(
      "SELECT username FROM google_accounts WHERE subject = ?"
    )
      .bind(profile.sub)
      .first<{ username: string }>();
    if (!account) return signInReturn(request, "failed", flow.join);

    const displayName =
      typeof profile.name === "string"
        ? profile.name.trim().slice(0, 80) || "Traveler"
        : "Traveler";
    const user = await env.DB.prepare(
      "INSERT INTO users (username, display_name, salt, password_hash, created_at) VALUES (?, ?, '', '', ?) ON CONFLICT(username) DO UPDATE SET display_name = excluded.display_name"
    )
      .bind(account.username, displayName, new Date().toISOString())
      .run();
    if (!user.success) return signInReturn(request, "failed", flow.join);

    const token = await issueSessionToken(
      env.DB,
      account.username,
      displayName,
      env
    );
    return signInReturn(
      request,
      "ok",
      flow.join,
      sessionCookieHeader(token, request)
    );
  } catch {
    return signInReturn(request, "failed", flow.join);
  }
}
