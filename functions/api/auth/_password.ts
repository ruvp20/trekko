import {
  ensureSchema,
  errorResponse,
  issueSessionToken,
  jsonResponse,
  sessionCookieHeader,
  timingSafeEqualHex,
  toHex,
  type D1Database,
  type PagesContext,
} from "../_db";

const ITERATIONS = 100_000;
const LEGACY_ITERATIONS = 10_000;
const WINDOW_SECONDS = 600;

async function hashPassword(
  password: string,
  salt: string,
  iterations: number
) {
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(password),
    "PBKDF2",
    false,
    ["deriveBits"]
  );
  return toHex(
    await crypto.subtle.deriveBits(
      {
        name: "PBKDF2",
        hash: "SHA-256",
        salt: encoder.encode(salt),
        iterations,
      },
      key,
      256
    )
  );
}

async function countAttempt(
  db: D1Database,
  prefix: string,
  value: string,
  cutoff: number
) {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(value)
  );
  const row = await db
    .prepare(
      "INSERT INTO password_attempts (bucket, window_start, attempts) VALUES (?, ?, 1) ON CONFLICT(bucket) DO UPDATE SET attempts = CASE WHEN window_start = excluded.window_start THEN attempts + 1 ELSE 1 END, window_start = excluded.window_start RETURNING attempts"
    )
    .bind(`${prefix}:${toHex(digest)}`, cutoff)
    .first<{ attempts: number }>();
  return row?.attempts ?? Infinity;
}

export async function passwordSignIn({
  request,
  env,
}: PagesContext): Promise<Response> {
  if (request.headers.get("Sec-Fetch-Site") === "cross-site")
    return errorResponse("Use Trekko to sign in.", 403);
  if (!request.headers.get("Content-Type")?.startsWith("application/json"))
    return errorResponse("Expected JSON.", 415);
  if (!env.DB) return errorResponse("Accounts are unavailable right now.", 503);
  const body = (await request.json().catch(() => null)) as {
    action?: unknown;
    username?: unknown;
    password?: unknown;
  } | null;
  const displayName =
    typeof body?.username === "string" ? body.username.trim() : "";
  const username = displayName.toLowerCase();
  const password = typeof body?.password === "string" ? body.password : "";
  const creating = body?.action === "create";
  if (
    (!creating && body?.action !== "signin") ||
    username.length < 2 ||
    username.length > 32 ||
    !password ||
    password.length > 128
  ) {
    return errorResponse("Enter a valid username and password.", 400);
  }
  if (creating && (!/^[a-z0-9_.-]+$/i.test(username) || password.length < 15)) {
    return errorResponse(
      "Use letters, numbers, dots, dashes or underscores for the username and at least 15 characters for the password.",
      400
    );
  }

  try {
    const db = env.DB;
    await ensureSchema(db);
    const now = Math.floor(Date.now() / 1000);
    const windowStart = now - (now % WINDOW_SECONDS);
    const ip = request.headers.get("CF-Connecting-IP") ?? "local";
    const ipCount = await countAttempt(db, "ip", ip, windowStart);
    if (ipCount === 1)
      await db
        .prepare("DELETE FROM password_attempts WHERE window_start < ?")
        .bind(windowStart)
        .run();
    if (
      ipCount > 36 ||
      (await countAttempt(db, "account", username, windowStart)) > 10
    ) {
      return jsonResponse(
        { error: "Too many attempts. Try again in a few minutes." },
        429,
        {
          "Retry-After": String(windowStart + WINDOW_SECONDS - now),
        }
      );
    }

    let name: string;
    if (creating) {
      const salt = toHex(crypto.getRandomValues(new Uint8Array(16)));
      const hash = await hashPassword(password, salt, ITERATIONS);
      const registered = await db
        .prepare(
          "INSERT INTO users (username, display_name, salt, password_hash, created_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT(username) DO NOTHING RETURNING display_name"
        )
        .bind(
          username,
          displayName,
          salt,
          `v2:${hash}`,
          new Date().toISOString()
        )
        .first<{ display_name: string }>();
      if (!registered)
        return errorResponse("That username is already in use.", 409);
      name = registered.display_name;
    } else {
      const user = await db
        .prepare(
          "SELECT display_name, salt, password_hash FROM users WHERE username = ?"
        )
        .bind(username)
        .first<{ display_name: string; salt: string; password_hash: string }>();
      const legacy = Boolean(
        user && /^[a-f0-9]{64}$/i.test(user.password_hash)
      );
      const expected = legacy
        ? user?.password_hash
        : user?.password_hash.startsWith("v2:")
          ? user.password_hash.slice(3)
          : "";
      const hash = await hashPassword(
        password,
        user?.salt || "trekko-invalid-account",
        legacy ? LEGACY_ITERATIONS : ITERATIONS
      );
      if (!user || !expected || !timingSafeEqualHex(hash, expected)) {
        return errorResponse("Incorrect username or password.", 401);
      }
      if (legacy) {
        const upgraded = await hashPassword(password, user.salt, ITERATIONS);
        await db
          .prepare(
            "UPDATE users SET password_hash = ? WHERE username = ? AND password_hash = ?"
          )
          .bind(`v2:${upgraded}`, username, user.password_hash)
          .run();
      }
      name = user.display_name;
    }

    const token = await issueSessionToken(db, username, name, env);
    return jsonResponse(
      { user: { username, displayName: name } },
      creating ? 201 : 200,
      {
        "Set-Cookie": sessionCookieHeader(token, request),
      }
    );
  } catch {
    return errorResponse("Sign-in is temporarily unavailable. Try again.", 503);
  }
}
