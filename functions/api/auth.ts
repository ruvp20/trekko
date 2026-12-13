import {
  ensureSchema,
  errorResponse,
  extractAuthenticatedRequester,
  issueSessionToken,
  jsonResponse,
  timingSafeEqualHex,
  toHex,
  type PagesContext,
} from "./_db";

interface UserRow {
  username: string;
  display_name: string;
  salt: string;
  password_hash: string;
}

async function hashPassword(password: string, saltHex: string): Promise<string> {
  const keyMaterial = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(password),
    "PBKDF2",
    false,
    ["deriveBits"]
  );
  const bits = await crypto.subtle.deriveBits(
    {
      name: "PBKDF2",
      hash: "SHA-256",
      salt: new TextEncoder().encode(saltHex),
      iterations: 10000,
    },
    keyMaterial,
    256
  );
  return toHex(bits);
}

function sessionCookieHeader(token: string, request: Request): string {
  const isHttps = request.url.startsWith("https://");
  return `trekko_session=${encodeURIComponent(token)}; HttpOnly; Path=/; Max-Age=${60 * 60 * 24 * 30}; SameSite=Lax${isHttps ? "; Secure" : ""}`;
}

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
    return jsonResponse({
      ok: true,
      user: {
        username,
        displayName: existing?.display_name ?? username,
      },
    });
  } catch (err) {
    return errorResponse(err instanceof Error ? err.message : "Session check failed.", 500);
  }
}

export async function onRequestDelete(): Promise<Response> {
  return jsonResponse(
    { ok: true },
    200,
    { "Set-Cookie": "trekko_session=; HttpOnly; Path=/; Max-Age=0; SameSite=Lax" }
  );
}

export async function onRequestPost(context: PagesContext): Promise<Response> {
  if (!context.env.DB) {
    return errorResponse("D1 database binding (DB) is not configured.", 500);
  }

  try {
    await ensureSchema(context.env.DB);
    const body = (await context.request.json()) as {
      username?: string;
      password?: string;
    };

    const rawUser = (body?.username ?? "").trim();
    const password = body?.password ?? "";
    const usernameKey = rawUser.toLowerCase();

    if (usernameKey.length < 2 || usernameKey.length > 32) {
      return errorResponse("Username must be between 2 and 32 characters.", 400);
    }
    if (password.length < 4 || password.length > 128) {
      return errorResponse("Password must be at least 4 characters.", 400);
    }

    const existing = await context.env.DB.prepare(
      "SELECT username, display_name, salt, password_hash FROM users WHERE username = ?"
    )
      .bind(usernameKey)
      .first<UserRow>();

    if (existing) {
      const candidateHash = await hashPassword(password, existing.salt);
      if (!timingSafeEqualHex(candidateHash, existing.password_hash)) {
        return errorResponse("Incorrect password for this username.", 401);
      }
      const token = await issueSessionToken(
        context.env.DB,
        existing.username,
        existing.display_name,
        context.env
      );
      return jsonResponse(
        {
          ok: true,
          isNew: false,
          token,
          user: {
            username: existing.username,
            displayName: existing.display_name,
          },
        },
        200,
        { "Set-Cookie": sessionCookieHeader(token, context.request) }
      );
    }

    const saltBytes = new Uint8Array(16);
    crypto.getRandomValues(saltBytes);
    const saltHex = toHex(saltBytes);
    const passwordHash = await hashPassword(password, saltHex);

    await context.env.DB.prepare(
      "INSERT INTO users (username, display_name, salt, password_hash, created_at) VALUES (?, ?, ?, ?, ?)"
    )
      .bind(usernameKey, rawUser, saltHex, passwordHash, new Date().toISOString())
      .run();

    const token = await issueSessionToken(
      context.env.DB,
      usernameKey,
      rawUser,
      context.env
    );

    return jsonResponse(
      {
        ok: true,
        isNew: true,
        token,
        user: {
          username: usernameKey,
          displayName: rawUser,
        },
      },
      201,
      { "Set-Cookie": sessionCookieHeader(token, context.request) }
    );
  } catch (err) {
    return errorResponse(err instanceof Error ? err.message : "Login failed.", 500);
  }
}
