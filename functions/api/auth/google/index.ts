import { normalizeJoinCode, toHex, type PagesContext } from "../../_db";
import {
  googleConfig,
  googleFlowCookie,
  signInReturn,
  type GoogleFlow,
} from "../_google";

export async function onRequestGet(context: PagesContext): Promise<Response> {
  const { request } = context;
  const join = normalizeJoinCode(
    new URL(request.url).searchParams.get("join") ?? ""
  );
  const config = googleConfig(context);
  if (!config) return signInReturn(request, "unavailable", join);

  const flow: GoogleFlow = {
    state: toHex(crypto.getRandomValues(new Uint8Array(32))),
    verifier: toHex(crypto.getRandomValues(new Uint8Array(32))),
    join,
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
    code_challenge: challenge,
    code_challenge_method: "S256",
  }).toString();

  return new Response(null, {
    status: 303,
    headers: {
      Location: google.href,
      "Cache-Control": "no-store",
      "Referrer-Policy": "no-referrer",
      "Set-Cookie": googleFlowCookie(
        request,
        encodeURIComponent(JSON.stringify(flow))
      ),
    },
  });
}
