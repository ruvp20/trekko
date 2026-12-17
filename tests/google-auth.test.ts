import assert from "node:assert/strict";
import { pbkdf2Sync } from "node:crypto";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import { test } from "node:test";
import {
  resetSchemaCacheForTests,
  type D1Database,
  type D1PreparedStatement,
  type Env,
} from "../functions/api/_db.ts";
import {
  onRequestGet as sessionGet,
  onRequestPost as passwordSignIn,
} from "../functions/api/auth.ts";
import {
  onRequestGet as startSignIn,
  onRequestPost as prepareSignIn,
} from "../functions/api/auth/google/index.ts";
import { onRequestPost as claimSignIn } from "../functions/api/auth/google/claim.ts";
import { onRequestGet as finishSignIn } from "../functions/api/auth/google/callback.ts";

const origin = "https://trekko1.pages.dev";
const callback = `${origin}/api/auth/google/callback`;

function localDatabase(sqlite: DatabaseSync): D1Database {
  return {
    prepare(query) {
      const sql = sqlite.prepare(query);
      let values: SQLInputValue[] = [];
      const statement: D1PreparedStatement = {
        bind(...params) {
          values = params as SQLInputValue[];
          return statement;
        },
        async first<T>() {
          return (sql.get(...values) as T | undefined) ?? null;
        },
        async all<T>() {
          return { success: true, results: sql.all(...values) as T[] };
        },
        async run() {
          sql.run(...values);
          return { success: true };
        },
      };
      return statement;
    },
  };
}

test("Google sign-in validates its state and keeps one workspace per verified subject", async (t) => {
  const sqlite = new DatabaseSync(":memory:");
  t.after(() => sqlite.close());
  resetSchemaCacheForTests();
  const env: Env = {
    DB: localDatabase(sqlite),
    GOOGLE_CLIENT_ID: "fake-client-id",
    GOOGLE_CLIENT_SECRET: "fake-client-secret",
    TREKKO_SESSION_SECRET: "test-only-session-key",
  };
  const mockFetch = t.mock.method(globalThis, "fetch", async (url, init) => {
    if (url === "https://oauth2.googleapis.com/token") {
      const body = new URLSearchParams(String(init?.body));
      assert.equal(body.get("redirect_uri"), callback);
      assert.equal(body.get("grant_type"), "authorization_code");
      assert.match(body.get("code_verifier") ?? "", /^[a-f0-9]{64}$/);
      return Response.json({ access_token: "mock-access-token" });
    }
    assert.equal(url, "https://openidconnect.googleapis.com/v1/userinfo");
    assert.equal(init?.headers?.Authorization, "Bearer mock-access-token");
    return Response.json({
      sub: "opaque-google-account-id",
      name: "Goa Traveler",
    });
  });

  async function start() {
    const res = await startSignIn({
      env,
      request: new Request(`${origin}/api/auth/google?join=ABC123`),
      params: {},
    });
    assert.equal(res.status, 303);
    const target = new URL(res.headers.get("Location")!);
    assert.equal(target.origin, "https://accounts.google.com");
    assert.equal(target.searchParams.get("redirect_uri"), callback);
    assert.equal(target.searchParams.get("code_challenge_method"), "S256");
    const setCookie = res.headers.get("Set-Cookie")!;
    assert.match(setCookie, /HttpOnly/);
    assert.match(setCookie, /Secure/);
    return {
      state: target.searchParams.get("state"),
      cookie: setCookie.split(";")[0],
    };
  }

  const firstFlow = await start();
  const badResult = await finishSignIn({
    env,
    params: {},
    request: new Request(`${callback}?state=invalid&code=example`, {
      headers: { Cookie: firstFlow.cookie },
    }),
  });
  assert.equal(badResult.headers.get("Location"), "/?google=expired");
  assert.equal(mockFetch.mock.callCount(), 0);

  async function finish(flow: Awaited<ReturnType<typeof start>>) {
    const result = await finishSignIn({
      env,
      params: {},
      request: new Request(`${callback}?state=${flow.state}&code=example`, {
        headers: { Cookie: flow.cookie },
      }),
    });
    assert.equal(result.headers.get("Location"), "/?google=ok&join=ABC123");
    const cookie = result.headers
      .getSetCookie()
      .find((value) => value.startsWith("trekko_session="));
    assert.ok(cookie);
    assert.match(cookie, /HttpOnly/);
    const response = await sessionGet({
      env,
      params: {},
      request: new Request(`${origin}/api/auth`, {
        headers: { Cookie: cookie.split(";")[0] },
      }),
    });
    assert.equal(response.status, 200);
    return (await response.json()).user;
  }

  const firstUser = await finish(firstFlow);
  const nextUser = await finish(await start());
  assert.equal(firstUser.displayName, "Goa Traveler");
  assert.equal(firstUser.username, nextUser.username);
});

test("Google can return without cookies and only the original window can claim the session", async (t) => {
  const sqlite = new DatabaseSync(":memory:");
  t.after(() => sqlite.close());
  resetSchemaCacheForTests();
  const env: Env = {
    DB: localDatabase(sqlite),
    GOOGLE_CLIENT_ID: "fake-client-id",
    GOOGLE_CLIENT_SECRET: "fake-client-secret",
    TREKKO_SESSION_SECRET: "test-only-session-key",
  };
  t.mock.method(globalThis, "fetch", async (url) =>
    url === "https://oauth2.googleapis.com/token"
      ? Response.json({ access_token: "test-access-token" })
      : Response.json({ sub: "separate-browser-subject", name: "Traveler" })
  );

  const prepared = await prepareSignIn({
    request: new Request(`${origin}/api/auth/google?join=ABC123`, {
      method: "POST",
    }),
    env,
    params: {},
  });
  assert.equal(prepared.status, 200);
  const { state, proof, authorizationUrl } = await prepared.json();
  assert.equal(new URL(authorizationUrl).searchParams.get("state"), state);
  assert.ok(!authorizationUrl.includes(proof));

  const claim = (value: string) =>
    claimSignIn({
      request: new Request(`${origin}/api/auth/google/claim`, {
        method: "POST",
        body: JSON.stringify({ state, proof: value }),
      }),
      env,
      params: {},
    });
  assert.equal((await claim(proof)).status, 202);
  const blockedBrowser = await finishSignIn({
    request: new Request(
      `${callback}?state=${state}&error=disallowed_useragent`
    ),
    env,
    params: {},
  });
  assert.equal(
    blockedBrowser.headers.get("Location"),
    "/?google=browser&join=ABC123"
  );
  const pending = await claim(proof);
  assert.equal(pending.status, 202);
  assert.equal((await pending.json()).stage, "browser");
  const callbackUrl = `${callback}?state=${state}&code=example`;
  const prefetch = await finishSignIn({
    request: new Request(callbackUrl, {
      headers: { "Sec-Purpose": "prefetch" },
    }),
    env,
    params: {},
  });
  assert.equal(prefetch.status, 204);
  assert.equal((await claim(proof)).status, 202);
  const finished = await finishSignIn({
    request: new Request(callbackUrl),
    env,
    params: {},
  });
  const repeated = await finishSignIn({
    request: new Request(callbackUrl),
    env,
    params: {},
  });
  assert.equal(repeated.headers.get("Location"), "/?google=handoff");
  assert.equal(finished.headers.get("Location"), "/?google=handoff");
  assert.ok(
    !finished.headers
      .getSetCookie()
      .some((cookie) => cookie.startsWith("trekko_session="))
  );
  assert.equal((await claim("f".repeat(64))).status, 410);
  const signedIn = await claim(proof);
  assert.equal(signedIn.status, 200);
  assert.match(
    signedIn.headers.get("Set-Cookie") ?? "",
    /trekko_session=.*HttpOnly/
  );
  assert.equal((await claim(proof)).status, 410);
});

test("password accounts can register and sign in without opening a Google account", async (t) => {
  const sqlite = new DatabaseSync(":memory:");
  t.after(() => sqlite.close());
  resetSchemaCacheForTests();
  const env: Env = {
    DB: localDatabase(sqlite),
    TREKKO_SESSION_SECRET: "test-only-session-key",
  };
  const password = "a test-only long password";
  const request = (action: string, value: string) =>
    passwordSignIn({
      env,
      params: {},
      request: new Request(`${origin}/api/auth`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action,
          username: "TrekTraveler",
          password: value,
        }),
      }),
    });
  assert.equal((await request("signin", password)).status, 401);
  assert.equal((await request("create", "short")).status, 400);
  const created = await request("create", password);
  assert.equal(created.status, 201);
  assert.match(created.headers.get("Set-Cookie") ?? "", /HttpOnly/);
  assert.equal((await request("create", password)).status, 409);
  assert.equal((await request("signin", "incorrect password")).status, 401);
  const signedIn = await request("signin", password);
  assert.equal(signedIn.status, 200);
  assert.equal((await signedIn.json()).user.username, "trektraveler");
  assert.equal(
    sqlite.prepare("SELECT COUNT(*) AS count FROM users").get()?.count,
    1
  );
  const salt = "legacy-salt";
  sqlite
    .prepare("UPDATE users SET salt = ?, password_hash = ? WHERE username = ?")
    .run(
      salt,
      pbkdf2Sync("old-password", salt, 10_000, 32, "sha256").toString("hex"),
      "trektraveler"
    );
  assert.equal((await request("signin", "old-password")).status, 200);
  assert.match(
    String(
      sqlite.prepare("SELECT password_hash FROM users").get()?.password_hash
    ),
    /^v2:/
  );
});
