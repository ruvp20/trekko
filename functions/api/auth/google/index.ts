import {
  ensureSchema,
  errorResponse,
  jsonResponse,
  normalizeJoinCode,
  toHex,
  type PagesContext,
} from "../../_db";
import {
  googleConfig,
  googleNonce,
  googleNow,
  GOOGLE_FLOW_MAX_AGE,
  hashGoogleProof,
  googleFlowCookie,
  signInReturn,
  type GoogleFlow,
} from "../_google";

async function start(
  context: PagesContext,
  prepared: boolean
): Promise<Response> {
  const { request, env } = context;
  const join = normalizeJoinCode(
    new URL(request.url).searchParams.get("join") ?? ""
  );
  const config = googleConfig(context);
  if (!config)
    return prepared
      ? errorResponse("Google sign-in is not configured on this site.", 503)
      : signInReturn(request, "unavailable", join);

  const flow: GoogleFlow = {
    state: toHex(crypto.getRandomValues(new Uint8Array(32))),
    verifier: toHex(crypto.getRandomValues(new Uint8Array(32))),
    join,
    handoff: prepared && new URL(request.url).searchParams.get("handoff") === "1",
  };
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(flow.verifier)
  );
  const challenge = btoa(String.fromCharCode(...new Uint8Array(digest)))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
  const google = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  google.search = new URLSearchParams({
    client_id: config.id,
    redirect_uri: config.redirectUri,
    response_type: "code",
    scope: "openid profile",
    prompt: "select_account",
    state: flow.state,
    nonce: await googleNonce(flow.verifier),
    code_challenge: challenge,
    code_challenge_method: "S256",
  }).toString();

  const cookie = googleFlowCookie(
    request,
    encodeURIComponent(JSON.stringify(flow))
  );
  if (prepared) {
    const proof = toHex(crypto.getRandomValues(new Uint8Array(32)));
    try {
      await ensureSchema(env.DB);
      const now = googleNow();
      await env.DB.prepare(
        "DELETE FROM google_signin_flows WHERE expires_at <= ?"
      )
        .bind(now)
        .run();
      const saved = await env.DB.prepare(
        "INSERT INTO google_signin_flows (state, verifier, proof_hash, join_code, expires_at) VALUES (?, ?, ?, ?, ?)"
      )
        .bind(
          flow.state,
          flow.verifier,
          await hashGoogleProof(proof),
          join,
          now + GOOGLE_FLOW_MAX_AGE
        )
        .run();
      if (!saved.success)
        return errorResponse("Could not start Google sign-in. Try again.", 503);
      return jsonResponse(
        { authorizationUrl: google.href, state: flow.state, proof },
        200,
        { "Set-Cookie": cookie }
      );
    } catch {
      return errorResponse("Could not start Google sign-in. Try again.", 503);
    }
  }

  return new Response(null, {
    status: 303,
    headers: {
      Location: google.href,
      "Cache-Control": "no-store",
      "Referrer-Policy": "no-referrer",
      "Set-Cookie": cookie,
    },
  });
}

export function onRequestGet(context: PagesContext): Promise<Response> {
  return start(context, false);
}

export function onRequestPost(context: PagesContext): Promise<Response> {
  if (context.request.headers.get("Sec-Fetch-Site") === "cross-site") {
    return Promise.resolve(
      errorResponse("Start Google sign-in in Trekko.", 403)
    );
  }
  return start(context, true);
}
