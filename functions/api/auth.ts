import { ensureSchema, errorResponse, jsonResponse, type PagesContext } from "./_db";

interface UserRow {
  username: string;
  display_name: string;
  salt: string;
  password_hash: string;
}

function toHex(bytes: ArrayBuffer | Uint8Array): string {
  const arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  return Array.from(arr, (b) => b.toString(16).padStart(2, "0")).join("");
}

function timingSafeEqualHex(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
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
      return jsonResponse({
        ok: true,
        isNew: false,
        user: {
          username: existing.username,
          displayName: existing.display_name,
        },
      });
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

    return jsonResponse(
      {
        ok: true,
        isNew: true,
        user: {
          username: usernameKey,
          displayName: rawUser,
        },
      },
      201
    );
  } catch (err) {
    return errorResponse(err instanceof Error ? err.message : "Login failed.", 500);
  }
}
