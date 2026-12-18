import assert from "node:assert/strict";
import { test } from "node:test";
import { enqueueSyncOperation, flushSyncQueue, readSyncQueueSync } from "../src/lib/sync-queue.ts";

test("new edits queued during a network write are uploaded without being discarded", async (t) => {
  const values = new Map<string, string>();
  const localStorage = {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
    removeItem: (key: string) => values.delete(key),
  };
  const windowDescriptor = Object.getOwnPropertyDescriptor(globalThis, "window");
  const navigatorDescriptor = Object.getOwnPropertyDescriptor(globalThis, "navigator");
  Object.defineProperty(globalThis, "window", { configurable: true, value: { localStorage } });
  Object.defineProperty(globalThis, "navigator", { configurable: true, value: { onLine: true } });
  t.after(() => {
    if (windowDescriptor) Object.defineProperty(globalThis, "window", windowDescriptor);
    else Reflect.deleteProperty(globalThis, "window");
    if (navigatorDescriptor) Object.defineProperty(globalThis, "navigator", navigatorDescriptor);
    else Reflect.deleteProperty(globalThis, "navigator");
  });

  const workspaceKey = "trekko-state-v1:traveler";
  values.set("trekko-auth-v1", JSON.stringify({ username: "traveler", mode: "account" }));
  let finishFirst!: () => void;
  let firstStarted!: () => void;
  const firstRequest = new Promise<void>((resolve) => { firstStarted = resolve; });
  const firstCompleted = new Promise<void>((resolve) => { finishFirst = resolve; });
  const calls: string[] = [];
  t.mock.method(globalThis, "fetch", async (url, options) => {
    calls.push(String(url));
    assert.equal(options?.headers?.["x-trekko-account"], "traveler");
    if (calls.length === 1) {
      firstStarted();
      await firstCompleted;
    }
    return Response.json({ ok: true });
  });

  enqueueSyncOperation("delete_trip", "first-trip", undefined, { workspaceKey });
  const draining = flushSyncQueue(undefined, workspaceKey);
  await firstRequest;
  enqueueSyncOperation("delete_trip", "second-trip", undefined, { workspaceKey });
  enqueueSyncOperation("delete_trip", "other-account-trip", undefined, { workspaceKey: "trekko-state-v1:other" });
  finishFirst();
  assert.equal((await draining).sent, 2);
  assert.deepEqual(calls, ["/api/trips/first-trip", "/api/trips/second-trip"]);
  assert.deepEqual(readSyncQueueSync(workspaceKey), []);
  assert.equal(readSyncQueueSync("trekko-state-v1:other").length, 1);
});
