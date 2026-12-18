import { passwordSignIn } from "./auth/_password";
import {
  ensureSchema,
  errorResponse,
  extractAuthenticatedRequester,
  issueSessionToken,
  jsonResponse,
  sessionCookieHeader,
  type PagesContext,
} from "./_db";

export async function onRequestGet(context: PagesContext): Promise<Response> {
  if (!context.env.DB) {
    return errorResponse("D1 database binding (DB) is not configured.", 500);
  }
  try {
    await ensureSchema(context.env.DB);
    const username = await extractAuthenticatedRequester(
      context.request,
      context.env.DB,
      context.env
    );
    if (!username) {
      return errorResponse("Not authenticated.", 401);
    }
    const existing = await context.env.DB.prepare(
      "SELECT username, display_name FROM users WHERE username = ?"
    )
      .bind(username)
      .first<{ username: string; display_name: string }>();
    const displayName = existing?.display_name ?? username;
    const token = await issueSessionToken(context.env.DB, username, displayName, context.env);
    return jsonResponse({
      ok: true,
      user: {
        username,
        displayName,
      },
    }, 200, { "Set-Cookie": sessionCookieHeader(token, context.request) });
  } catch (err) {
    return errorResponse(
      err instanceof Error ? err.message : "Session check failed.",
      500
    );
  }
}

export async function onRequestDelete(
  context: PagesContext
): Promise<Response> {
  return jsonResponse({ ok: true }, 200, {
    "Set-Cookie": sessionCookieHeader("", context.request),
  });
}

export function onRequestPost(context: PagesContext): Promise<Response> {
  return passwordSignIn(context);
}
