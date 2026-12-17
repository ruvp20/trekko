import {
  errorResponse,
  issueSessionToken,
  jsonResponse,
  sessionCookieHeader,
  type PagesContext,
} from "../../_db";
import { googleNow, GOOGLE_FLOW_KEY, hashGoogleProof } from "../_google";

export async function onRequestPost({
  request,
  env,
}: PagesContext): Promise<Response> {
  if (request.headers.get("Sec-Fetch-Site") === "cross-site") {
    return errorResponse("Return to Trekko to finish signing in.", 403);
  }
  if (!env.DB) return errorResponse("Google sign-in is unavailable.", 503);

  const body = await request.json().catch(() => null);
  if (
    typeof body?.state !== "string" ||
    typeof body.proof !== "string" ||
    !GOOGLE_FLOW_KEY.test(body.state) ||
    !GOOGLE_FLOW_KEY.test(body.proof)
  ) {
    return errorResponse("Invalid sign-in request.", 400);
  }
  try {
    const proofHash = await hashGoogleProof(body.proof);
    const now = googleNow();
    const account = await env.DB.prepare(
      "DELETE FROM google_signin_flows WHERE state = ? AND proof_hash = ? AND expires_at > ? AND username IS NOT NULL RETURNING username, display_name"
    )
      .bind(body.state, proofHash, now)
      .first<{ username: string; display_name: string }>();
    if (!account) {
      const pending = await env.DB.prepare(
        "SELECT google_signin_outcomes.stage FROM google_signin_flows LEFT JOIN google_signin_outcomes USING (state) WHERE state = ? AND proof_hash = ? AND expires_at > ?"
      )
        .bind(body.state, proofHash, now)
        .first<{ stage: string | null }>();
      return pending
        ? jsonResponse({ pending: true, stage: pending.stage }, 202)
        : errorResponse("This sign-in request has expired.", 410);
    }

    const token = await issueSessionToken(
      env.DB,
      account.username,
      account.display_name,
      env
    );
    return jsonResponse(
      {
        user: { username: account.username, displayName: account.display_name },
      },
      200,
      {
        "Set-Cookie": sessionCookieHeader(token, request),
      }
    );
  } catch {
    return errorResponse("Could not finish Google sign-in. Try again.", 503);
  }
}
