import { beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  issueSessionToken,
  resetSchemaCacheForTests,
  type D1Database,
  type D1PreparedStatement,
  type PagesContext,
} from "../functions/api/_db.ts";
import {
  onRequestGet as expensesGet,
  onRequestPost as expensesPost,
} from "../functions/api/expenses/index.ts";
import { onRequestPost as notificationsPost } from "../functions/api/notifications.ts";
import {
  onRequestGet as settlementsGet,
  onRequestPost as settlementsPost,
} from "../functions/api/settlements/index.ts";
import { onRequestPost as joinPost } from "../functions/api/trips/join.ts";
import {
  onRequestGet as tripsListGet,
  onRequestPost as tripsCreatePost,
} from "../functions/api/trips/index.ts";
import {
  onRequestDelete as tripDelete,
  onRequestGet as tripGet,
  onRequestPut as tripPut,
} from "../functions/api/trips/[id].ts";
import { calculateSplitAllocations, computeFinancialLedger } from "../src/lib/expense-engine.ts";
import type { Trip } from "../src/types/trip.ts";

class InMemoryD1Mock implements D1Database {
  public trips = new Map<
    string,
    { id: string; join_code: string; owner_username?: string | null; data: string; updated_at?: string }
  >();
  public appConfig = new Map<string, string>([
    ["session_hmac_secret", "unit-test-hmac-secret-key"],
  ]);
  public batchCallCount = 0;
  public beforeBatch?: () => void;

  prepare(query: string): D1PreparedStatement {
    const trips = this.trips;
    const appConfig = this.appConfig;
    let params: unknown[] = [];

    const stmt: D1PreparedStatement = {
      bind(...values: unknown[]) {
        params = values;
        return stmt;
      },
      async first<T>() {
        if (query.includes("FROM app_config WHERE key = ?")) {
          const val = appConfig.get(String(params[0]));
          return (val !== undefined ? ({ value: val } as T) : null);
        }
        if (query.includes("FROM trips WHERE id = ?")) {
          const row = trips.get(String(params[0]));
          return (row as T) ?? null;
        }
        if (query.includes("join_code = ?") || query.includes("UPPER(join_code) = ?")) {
          const code = String(params[0]).toUpperCase();
          const excludeId = query.includes("id != ?") ? String(params[1]) : null;
          const hit = Array.from(trips.values()).find(
            (t) =>
              t.join_code.toUpperCase() === code &&
              (excludeId === null || t.id !== excludeId)
          );
          return (hit as T) ?? null;
        }
        return null;
      },
      async all<T>() {
        if (query.includes("PRAGMA table_info(trips)")) {
          return {
            results: [
              { name: "id" },
              { name: "join_code" },
              { name: "owner_username" },
              { name: "data" },
            ] as T[],
            success: true,
          };
        }
        if (query.includes("FROM trips")) {
          return {
            results: Array.from(trips.values()) as T[],
            success: true,
          };
        }
        return { results: [] as T[], success: true };
      },
      async run() {
        if (query.startsWith("INSERT INTO trip_write_guard")) {
          const [id, snapshot] = params;
          if ((trips.get(String(id))?.data ?? null) !== snapshot) {
            throw new Error("CHECK constraint failed: snapshot_valid = 1");
          }
        } else if (query.startsWith("INSERT OR IGNORE INTO app_config") || query.startsWith("INSERT INTO app_config")) {
          const [k, v] = params as [string, string];
          if (!appConfig.has(k) || !query.includes("IGNORE")) {
            appConfig.set(k, v);
          }
        } else if (query.startsWith("INSERT INTO trips")) {
          const [id, join_code, , , owner_username, , data, updated_at] = params as [
            string,
            string,
            string,
            string,
            string | null,
            number,
            string,
            string,
          ];
          trips.set(id, {
            id,
            join_code,
            owner_username,
            data,
            updated_at,
          });
        } else if (query.startsWith("DELETE FROM trips WHERE id = ?")) {
          trips.delete(String(params[0]));
        }
        return { success: true, meta: { changes: 1 } };
      },
    };
    return stmt;
  }

  async batch(statements: D1PreparedStatement[]) {
    this.batchCallCount += 1;
    this.beforeBatch?.();
    const res = [];
    for (const st of statements) {
      await st.run();
      res.push({ success: true });
    }
    return res;
  }
}

async function authHeaders(
  db: D1Database,
  username: string,
  displayName = username
): Promise<Record<string, string>> {
  const token = await issueSessionToken(db, username, displayName);
  return {
    "Content-Type": "application/json",
    Authorization: `Bearer ${token}`,
  };
}

function makeCtx<P extends Record<string, string>>(
  db: D1Database,
  request: Request,
  params = {} as P
): PagesContext<P> {
  return {
    request,
    env: { DB: db },
    params,
  };
}

function seedBaseTrip(): Trip {
  return {
    id: "trip-101",
    name: "Girnar",
    destination: "Junagadh",
    country: "India",
    originCity: "Ahmedabad",
    startDate: "2026-12-10",
    endDate: "2026-12-12",
    status: "upcoming",
    budgetINR: 20000,
    baseCurrency: "INR",
    notes: "",
    joinCode: "739204",
    ownerUsername: "dhruv",
    ownerMemberId: "usr-dhruv",
    members: [
      { id: "usr-dhruv", name: "Dhruv", username: "dhruv", initials: "DH", role: "owner", isSelf: true, status: "active" },
      { id: "usr-daksh", name: "Daksh", username: "daksh", initials: "DK", role: "member", status: "active" },
    ],
    days: [
      {
        dayNumber: 1,
        dateISO: "2026-12-10",
        dayBadge: "10",
        title: "Day 1",
        subtitle: "Arrival",
        plannedBudgetINR: 5000,
        stops: [],
      },
    ],
    expenses: [
      {
        id: "exp-hist",
        title: "Prior Train",
        amountINR: 1000,
        category: "train",
        subCategory: "Train",
        paidById: "usr-dhruv",
        splitType: "equal",
        splitWithIds: ["usr-dhruv", "usr-daksh"],
        payers: [{ memberId: "usr-dhruv", paidMinor: 100000 }],
        shares: [
          { memberId: "usr-dhruv", shareMinor: 50000, included: true },
          { memberId: "usr-daksh", shareMinor: 50000, included: true },
        ],
        splitMethod: "equal",
        baseCurrency: "INR",
        baseAmountMinor: 100000,
        originalCurrency: "INR",
        originalAmountMinor: 100000,
        exchangeRate: 1,
        dayNumber: 1,
        dateLabel: "10 Dec",
        version: 1,
      },
    ],
    packingTasks: [],
    settledTransfers: {},
    settlements: [],
  };
}

describe("Backend Expense & Membership API Integration", () => {
  let db: InMemoryD1Mock;

  beforeEach(() => {
    resetSchemaCacheForTests();
    db = new InMemoryD1Mock();
    const seeded = seedBaseTrip();
    db.trips.set(seeded.id, {
      id: seeded.id,
      join_code: seeded.joinCode,
      data: JSON.stringify(seeded),
    });
  });

  it("syncs newly created groups, expenses and trip plans between two sessions of the same account", async () => {
    const mobile = await authHeaders(db, "dhruv", "Mobile session");
    const laptop = await authHeaders(db, "dhruv", "Laptop session");
    const origin = "https://trekko1.pages.dev";
    const createdTrip = { ...seedBaseTrip(), id: "device-sync-trip", joinCode: "SYNC42", expenses: [] };
    const created = await tripsCreatePost(makeCtx(db, new Request(`${origin}/api/trips`, {
      method: "POST", headers: mobile, body: JSON.stringify({ trip: createdTrip }),
    })));
    assert.equal(created.status, 201);

    const readLaptop = async () => {
      const response = await tripsListGet(makeCtx(db, new Request(`${origin}/api/trips`, { headers: laptop })));
      assert.equal(response.status, 200);
      const { trips } = await response.json() as { trips: Trip[] };
      const trip = trips.find((item) => item.id === createdTrip.id);
      assert.ok(trip);
      return trip;
    };
    const laptopTrip = await readLaptop();
    const expense = seedBaseTrip().expenses[0];
    const expenseResult = await expensesPost(makeCtx(db, new Request(`${origin}/api/expenses`, {
      method: "POST", headers: mobile, body: JSON.stringify({ tripId: createdTrip.id, action: "create", expense }),
    })));
    assert.equal(expenseResult.status, 201);

    // The laptop plans the trip using its earlier snapshot. The server must
    // preserve the expense already saved from the mobile session.
    laptopTrip.days[0].title = "Explore Girnar";
    const planned = await tripPut(makeCtx(db, new Request(`${origin}/api/trips/${createdTrip.id}`, {
      method: "PUT", headers: laptop, body: JSON.stringify({ trip: laptopTrip }),
    }), { id: createdTrip.id }));
    assert.equal(planned.status, 200);
    const updated = await readLaptop();
    assert.equal(updated.days[0].title, "Explore Girnar");
    assert.equal(updated.expenses[0].id, expense.id);
    const replay = await tripsCreatePost(makeCtx(db, new Request(`${origin}/api/trips`, {
      method: "POST", headers: mobile, body: JSON.stringify({ trip: createdTrip }),
    })));
    assert.equal(replay.status, 200);
    assert.equal((await readLaptop()).expenses[0].id, expense.id);
    const mismatch = await tripsListGet(makeCtx(db, new Request(`${origin}/api/trips`, {
      headers: { ...mobile, "x-trekko-account": "different-account" },
    })));
    assert.equal(mismatch.status, 401);
  });

  it("marks only the selected notifications as read for the authenticated member", async () => {
    const row = db.trips.get("trip-101")!;
    const trip = JSON.parse(row.data) as Trip;
    trip.notifications = ["old", "new", "other"].map((id) => ({
      id, kind: "expense_added", title: id, body: "Group update",
      recipientIds: [id === "other" ? "usr-dhruv" : "usr-daksh"],
      read: false, readByIds: [], createdAt: new Date().toISOString(),
    }));
    row.data = JSON.stringify(trip);
    const response = await notificationsPost(makeCtx(db, new Request("https://trekko1.pages.dev/api/notifications", {
      method: "POST", headers: await authHeaders(db, "daksh"),
      body: JSON.stringify({ tripId: trip.id, action: "mark_read", notificationIds: ["old", "other"] }),
    })));
    assert.equal(response.status, 200);
    const stored = JSON.parse(db.trips.get(trip.id)!.data) as Trip;
    assert.deepEqual(stored.notifications?.find(n => n.id === "old")?.readByIds, ["usr-daksh"]);
    assert.deepEqual(stored.notifications?.find(n => n.id === "new")?.readByIds, []);
    assert.deepEqual(stored.notifications?.find(n => n.id === "other")?.readByIds, []);
  });

  it("rejects an outdated server snapshot before it can erase a concurrent write", async () => {
    const headers = await authHeaders(db, "dhruv");
    const expense = { ...seedBaseTrip().expenses[0], id: "new-device-expense" };
    const request = () => new Request("https://trekko1.pages.dev/api/expenses", {
      method: "POST", headers, body: JSON.stringify({ tripId: "trip-101", action: "create", expense }),
    });
    db.beforeBatch = () => {
      db.beforeBatch = undefined;
      const row = db.trips.get("trip-101")!;
      const trip = JSON.parse(row.data) as Trip;
      trip.days[0].title = "Updated on laptop";
      row.data = JSON.stringify(trip);
    };
    assert.equal((await expensesPost(makeCtx(db, request()))).status, 500);
    assert.equal((await expensesPost(makeCtx(db, request()))).status, 201);
    const trip = JSON.parse(db.trips.get("trip-101")!.data) as Trip;
    assert.equal(trip.days[0].title, "Updated on laptop");
    assert.ok(trip.expenses.some((item) => item.id === expense.id));
  });

  it("adds joined member cleanly without retroactively splitting historical expenses", async () => {
    const unauthReq = new Request("https://trekko1.pages.dev/api/trips/join", {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-trekko-user": "maulik" },
      body: JSON.stringify({
        code: "739204",
        memberName: "Maulik",
        username: "maulik",
      }),
    });
    const unauthRes = await joinPost(makeCtx(db, unauthReq));
    assert.equal(unauthRes.status, 401);

    const req = new Request("https://trekko1.pages.dev/api/trips/join", {
      method: "POST",
      headers: await authHeaders(db, "maulik", "Maulik"),
      body: JSON.stringify({
        code: "739204",
        memberName: "Maulik",
        username: "maulik",
      }),
    });

    const res = await joinPost(makeCtx(db, req));
    assert.equal(res.status, 200);
    const body = (await res.json()) as { trip: Trip };
    assert.equal(body.trip.members.length, 3);
    const maulik = body.trip.members.find((m) => m.name === "Maulik");
    assert.ok(maulik);
    assert.equal(maulik.status, "active");

    // Historical expense remains split ONLY between Dhruv & Daksh
    const hist = body.trip.expenses[0];
    assert.deepEqual(hist.splitWithIds, ["usr-dhruv", "usr-daksh"]);
    assert.equal(db.batchCallCount, 1);
  });

  it("enforces member authorization, server split validation, idempotency & version conflict", async () => {
    // 0. Raw spoofed x-trekko-user without signed Bearer token rejected (401)
    const spoofedReq = new Request("https://trekko1.pages.dev/api/expenses", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-trekko-user": "dhruv",
      },
      body: JSON.stringify({
        tripId: "trip-101",
        action: "create",
        expense: { id: "exp-spoof", title: "Spoof", amountINR: 100 },
      }),
    });
    assert.equal((await expensesPost(makeCtx(db, spoofedReq))).status, 401);

    // 1. Authenticated non-member rejected (403)
    const unauthReq = new Request("https://trekko1.pages.dev/api/expenses", {
      method: "POST",
      headers: await authHeaders(db, "intruder", "Intruder"),
      body: JSON.stringify({
        tripId: "trip-101",
        action: "create",
        expense: {
          id: "exp-bad",
          title: "Hack",
          amountINR: 500,
          category: "food",
          subCategory: "Food",
          paidById: "usr-dhruv",
          splitType: "equal",
          splitWithIds: ["usr-dhruv"],
          baseAmountMinor: 50000,
          originalAmountMinor: 50000,
          originalCurrency: "INR",
          baseCurrency: "INR",
          dayNumber: 1,
          dateLabel: "12 Dec",
        },
      }),
    });
    const unauthRes = await expensesPost(makeCtx(db, unauthReq));
    assert.equal(unauthRes.status, 403);

    // 2. Duplicate idempotency key deduplicated cleanly
    const validPayload = {
      tripId: "trip-101",
      action: "create",
      expense: {
        id: "exp-new-1",
        title: "Private tea",
        amountINR: 200,
        category: "food",
        subCategory: "Drinks",
        paidById: "usr-dhruv",
        splitType: "selected",
        splitWithIds: ["usr-dhruv"],
        payers: [{ memberId: "usr-dhruv", paidMinor: 20000 }],
        shares: [{ memberId: "usr-dhruv", shareMinor: 20000, included: true }],
        splitMethod: "personal",
        isPersonal: true,
        isPrivate: true,
        receipt: {
          fileName: "tea.jpg",
          mimeType: "image/jpeg",
          dataUrl: "data:image/jpeg;base64,AAAA",
          uploadedAt: "2026-12-12T10:00:00Z",
        },
        baseAmountMinor: 20000,
        originalAmountMinor: 20000,
        originalCurrency: "INR",
        baseCurrency: "INR",
        exchangeRate: 1,
        dayNumber: 1,
        dateLabel: "12 Dec",
        idempotencyKey: "dup-exp-key",
      },
    };

    const dhruvHeaders = await authHeaders(db, "dhruv", "Dhruv");
    const dakshHeaders = await authHeaders(db, "daksh", "Daksh");

    const res1 = await expensesPost(
      makeCtx(
        db,
        new Request("https://trekko1.pages.dev/api/expenses", {
          method: "POST",
          headers: dhruvHeaders,
          body: JSON.stringify(validPayload),
        })
      )
    );
    assert.equal(res1.status, 201);

    const resDup = await expensesPost(
      makeCtx(
        db,
        new Request("https://trekko1.pages.dev/api/expenses", {
          method: "POST",
          headers: dhruvHeaders,
          body: JSON.stringify({
            ...validPayload,
            expense: { ...validPayload.expense, id: "exp-new-2" },
          }),
        })
      )
    );
    assert.equal(resDup.status, 200);
    const dupBody = (await resDup.json()) as { duplicate?: boolean; trip: Trip };
    assert.equal(dupBody.duplicate, true);
    assert.equal(dupBody.trip.expenses.length, 2);

    // 3. Stale optimistic lock version rejected with 409 Conflict
    const staleUpdate = await expensesPost(
      makeCtx(
        db,
        new Request("https://trekko1.pages.dev/api/expenses", {
          method: "POST",
          headers: dhruvHeaders,
          body: JSON.stringify({
            tripId: "trip-101",
            action: "update",
            expectedVersion: 0,
            expense: validPayload.expense,
          }),
        })
      )
    );
    assert.equal(staleUpdate.status, 409);

    // 4. Private personal expense & its receipt hidden from Daksh
    const getDaksh = await tripGet(
      makeCtx(
        db,
        new Request("https://trekko1.pages.dev/api/trips/trip-101", {
          headers: dakshHeaders,
        }),
        { id: "trip-101" }
      )
    );
    const dakshTrip = ((await getDaksh.json()) as { trip: Trip }).trip;
    assert.equal(dakshTrip.expenses.some((e) => e.id === "exp-new-1"), false);

    const dakshReceiptRes = await expensesGet(
      makeCtx(
        db,
        new Request("https://trekko1.pages.dev/api/expenses?tripId=trip-101&receiptExpenseId=exp-new-1", {
          headers: dakshHeaders,
        })
      )
    );
    assert.equal(dakshReceiptRes.status === 403 || dakshReceiptRes.status === 404, true);

    const dhruvReceiptRes = await expensesGet(
      makeCtx(
        db,
        new Request("https://trekko1.pages.dev/api/expenses?tripId=trip-101&receiptExpenseId=exp-new-1", {
          headers: dhruvHeaders,
        })
      )
    );
    assert.equal(dhruvReceiptRes.status, 200);
    const receiptBody = (await dhruvReceiptRes.json()) as { receipt?: { dataUrl?: string } };
    assert.equal(receiptBody.receipt?.dataUrl, "data:image/jpeg;base64,AAAA");
  });

  it("records payments immediately, supports retries and reversals", async () => {
    const dhruvHeaders = await authHeaders(db, "dhruv", "Dhruv");
    const dakshHeaders = await authHeaders(db, "daksh", "Daksh");

    const settlePayload = {
      tripId: "trip-101",
      action: "record",
      settlement: {
        id: "stl-test-1",
        fromMemberId: "usr-daksh",
        toMemberId: "usr-dhruv",
        amountMinor: 50000,
        currency: "INR",
        exchangeRate: 1,
        baseAmountMinor: 50000,
        method: "upi",
        settledAt: "2026-12-12T12:00:00Z",
        status: "pending_confirmation",
        proofDataUrl: "data:image/png;base64,BBBB",
        idempotencyKey: "stl-key-1",
        createdById: "usr-daksh",
      },
    };

    const r1 = await settlementsPost(
      makeCtx(
        db,
        new Request("https://trekko1.pages.dev/api/settlements", {
          method: "POST",
          headers: dakshHeaders,
          body: JSON.stringify(settlePayload),
        })
      )
    );
    assert.equal(r1.status, 201);
    const recordedTrip = ((await r1.json()) as { trip: Trip }).trip;
    assert.equal(recordedTrip.settlements?.[0]?.status, "confirmed");
    assert.equal(computeFinancialLedger(recordedTrip).totalSettledBaseMinor, 50000);
    assert.equal(computeFinancialLedger(recordedTrip).simplifiedTransfers.length, 0);
    assert.ok(!recordedTrip.notifications?.some(n => n.kind === "settlement_confirmation_needed"));

    // Duplicate retry returns same settlement without creating two records
    const rDup = await settlementsPost(
      makeCtx(
        db,
        new Request("https://trekko1.pages.dev/api/settlements", {
          method: "POST",
          headers: dakshHeaders,
          body: JSON.stringify({
            ...settlePayload,
            settlement: { ...settlePayload.settlement, id: "stl-test-2" },
          }),
        })
      )
    );
    assert.equal(rDup.status, 200);
    assert.equal(((await rDup.json()) as { trip: Trip }).trip.settlements?.length, 1);

    // A legacy confirmation retry is a no-op, because the payment is already recorded.
    const rSelfConfirm = await settlementsPost(
      makeCtx(
        db,
        new Request("https://trekko1.pages.dev/api/settlements", {
          method: "POST",
          headers: dakshHeaders,
          body: JSON.stringify({
            tripId: "trip-101",
            action: "confirm",
            settlementId: "stl-test-1",
          }),
        })
      )
    );
    assert.equal(rSelfConfirm.status, 200);

    // Lazy payment proof hydration works
    const proofRes = await settlementsGet(
      makeCtx(
        db,
        new Request("https://trekko1.pages.dev/api/settlements?tripId=trip-101&proofSettlementId=stl-test-1", {
          headers: dhruvHeaders,
        })
      )
    );
    assert.equal(proofRes.status, 200);
    assert.equal(((await proofRes.json()) as { proofDataUrl?: string }).proofDataUrl, "data:image/png;base64,BBBB");

    // Legacy rejection is handled as a reversal of the recorded entry.
    const rReject = await settlementsPost(
      makeCtx(
        db,
        new Request("https://trekko1.pages.dev/api/settlements", {
          method: "POST",
          headers: dhruvHeaders,
          body: JSON.stringify({
            tripId: "trip-101",
            action: "reject",
            settlementId: "stl-test-1",
            reason: "Not received yet",
          }),
        })
      )
    );
    assert.equal(rReject.status, 200);
    assert.equal(((await rReject.json()) as { trip: Trip }).trip.settlements?.[0]?.status, "reversed");

    // Record a second payment, then reverse it.
    await settlementsPost(
      makeCtx(
        db,
        new Request("https://trekko1.pages.dev/api/settlements", {
          method: "POST",
          headers: dakshHeaders,
          body: JSON.stringify({
            tripId: "trip-101",
            action: "record",
            settlement: {
              ...settlePayload.settlement,
              id: "stl-test-confirm",
              idempotencyKey: "stl-key-2",
            },
          }),
        })
      )
    );

    const rConfirm = await settlementsPost(
      makeCtx(
        db,
        new Request("https://trekko1.pages.dev/api/settlements", {
          method: "POST",
          headers: dhruvHeaders,
          body: JSON.stringify({
            tripId: "trip-101",
            action: "confirm",
            settlementId: "stl-test-confirm",
          }),
        })
      )
    );
    assert.equal(rConfirm.status, 200);
    const confirmedTrip = ((await rConfirm.json()) as { trip: Trip }).trip;
    assert.equal(
      confirmedTrip.settlements?.find((s) => s.id === "stl-test-confirm")?.status,
      "confirmed"
    );

    const rReverse = await settlementsPost(
      makeCtx(
        db,
        new Request("https://trekko1.pages.dev/api/settlements", {
          method: "POST",
          headers: dhruvHeaders,
          body: JSON.stringify({
            tripId: "trip-101",
            action: "reverse",
            settlementId: "stl-test-confirm",
            reason: "Bank bounce",
          }),
        })
      )
    );
    assert.equal(rReverse.status, 200);
    assert.equal(
      ((await rReverse.json()) as { trip: Trip }).trip.settlements?.find((s) => s.id === "stl-test-confirm")?.status,
      "reversed"
    );
    const row = db.trips.get("trip-101")!;
    const group = JSON.parse(row.data) as Trip;
    group.members.push({ id: "usr-neha", username: "neha", name: "Neha", initials: "N", role: "member", status: "active" });
    row.data = JSON.stringify(group);
    const nehaHeaders = await authHeaders(db, "neha");
    const thirdParty = await settlementsPost(makeCtx(db, new Request("https://trekko1.pages.dev/api/settlements", {
      method: "POST", headers: nehaHeaders, body: JSON.stringify({
        ...settlePayload, settlement: { ...settlePayload.settlement, id: "stl-third", idempotencyKey: "third-key" },
      }),
    })));
    assert.equal(thirdParty.status, 201);
    const thirdTrip = ((await thirdParty.json()) as { trip: Trip }).trip;
    assert.equal(thirdTrip.settlements?.find(s => s.id === "stl-third")?.createdById, "usr-neha");
    assert.equal(computeFinancialLedger(thirdTrip).totalSettledBaseMinor, 50000);
  });

  it("enforces RBAC, workspace isolation, alphanumeric invite codes & live member visibility", async () => {
    const aliceHeaders = await authHeaders(db, "alice", "Alice");
    const bobHeaders = await authHeaders(db, "bob", "Bob");

    // 1. Alice creates a trip with an alphanumeric 6-character code
    const createAliceReq = new Request("https://trekko1.pages.dev/api/trips", {
      method: "POST",
      headers: aliceHeaders,
      body: JSON.stringify({
        trip: {
          ...seedBaseTrip(),
          id: "trip-alice-1",
          name: "Spiti Drive",
          joinCode: "k7m4p9",
          ownerUsername: "alice",
          ownerMemberId: "usr-alice",
          members: [
            {
              id: "usr-alice",
              name: "Alice",
              username: "alice",
              initials: "AL",
              role: "owner",
              isSelf: true,
              status: "active",
            },
          ],
          expenses: [],
        },
      }),
    });
    const createRes = await tripsCreatePost(makeCtx(db, createAliceReq));
    assert.equal(createRes.status, 201);
    const createdBody = (await createRes.json()) as { trip: Trip };
    assert.equal(createdBody.trip.joinCode, "K7M4P9");
    assert.equal(createdBody.trip.ownerUsername, "alice");

    // 2. Unauthenticated or raw-header GET /api/trips is rejected (401)
    const unauthList = await tripsListGet(
      makeCtx(
        db,
        new Request("https://trekko1.pages.dev/api/trips", {
          headers: { "x-trekko-user": "alice" },
        })
      )
    );
    assert.equal(unauthList.status, 401);

    // 3. Outsider Bob cannot see Alice's trip or Dhruv's trip in his workspace, nor fetch by ID
    const bobListBefore = await tripsListGet(
      makeCtx(
        db,
        new Request("https://trekko1.pages.dev/api/trips", {
          headers: bobHeaders,
        })
      )
    );
    assert.equal(bobListBefore.status, 200);
    assert.equal(((await bobListBefore.json()) as { trips: Trip[] }).trips.length, 0);

    const bobDirectGet = await tripGet(
      makeCtx(
        db,
        new Request("https://trekko1.pages.dev/api/trips/trip-alice-1", {
          headers: bobHeaders,
        }),
        { id: "trip-alice-1" }
      )
    );
    assert.equal(bobDirectGet.status, 403);

    // 4. Bob joins via lowercase alphanumeric code; server normalizes & sets role = member
    const bobJoinRes = await joinPost(
      makeCtx(
        db,
        new Request("https://trekko1.pages.dev/api/trips/join", {
          method: "POST",
          headers: bobHeaders,
          body: JSON.stringify({ code: "k7m4p9", memberName: "Bob", username: "bob" }),
        })
      )
    );
    assert.equal(bobJoinRes.status, 200);
    const bobJoinedBody = (await bobJoinRes.json()) as { trip: Trip };
    assert.equal(
      bobJoinedBody.trip.members.find((m) => m.username === "bob")?.role,
      "member"
    );

    // 5. Alice's workspace poll now sees Bob immediately at runtime
    const aliceListAfter = await tripsListGet(
      makeCtx(
        db,
        new Request("https://trekko1.pages.dev/api/trips", {
          headers: aliceHeaders,
        })
      )
    );
    const aliceTrips = ((await aliceListAfter.json()) as { trips: Trip[] }).trips;
    assert.equal(aliceTrips.length, 1);
    assert.equal(aliceTrips[0].members.some((m) => m.username === "bob"), true);

    // 6. Joined member Bob sees the trip in his workspace, but CANNOT delete it or edit trip metadata (403)
    const bobDeleteRes = await tripDelete(
      makeCtx(
        db,
        new Request("https://trekko1.pages.dev/api/trips/trip-alice-1", {
          method: "DELETE",
          headers: bobHeaders,
        }),
        { id: "trip-alice-1" }
      )
    );
    assert.equal(bobDeleteRes.status, 403);

    const bobEditCodeRes = await tripPut(
      makeCtx(
        db,
        new Request("https://trekko1.pages.dev/api/trips/trip-alice-1", {
          method: "PUT",
          headers: bobHeaders,
          body: JSON.stringify({
            trip: { ...bobJoinedBody.trip, joinCode: "HACK99" },
          }),
        }),
        { id: "trip-alice-1" }
      )
    );
    assert.equal(bobEditCodeRes.status, 403);

    // 7. PUT /api/trips/[id] cannot overwrite protected financial collections
    const aliceTamperFinancials = await tripPut(
      makeCtx(
        db,
        new Request("https://trekko1.pages.dev/api/trips/trip-alice-1", {
          method: "PUT",
          headers: aliceHeaders,
          body: JSON.stringify({
            trip: {
              ...bobJoinedBody.trip,
              expenses: [
                {
                  ...seedBaseTrip().expenses[0],
                  id: "exp-injected",
                  amountINR: 999999,
                  baseAmountMinor: 99999900,
                },
              ],
            },
          }),
        }),
        { id: "trip-alice-1" }
      )
    );
    assert.equal(aliceTamperFinancials.status, 200);
    const afterPutTrip = ((await aliceTamperFinancials.json()) as { trip: Trip }).trip;
    assert.equal(afterPutTrip.expenses.length, 0);

    // 8. Owner Alice CAN delete her trip cleanly (200)
    const aliceDeleteRes = await tripDelete(
      makeCtx(
        db,
        new Request("https://trekko1.pages.dev/api/trips/trip-alice-1", {
          method: "DELETE",
          headers: aliceHeaders,
        }),
        { id: "trip-alice-1" }
      )
    );
    assert.equal(aliceDeleteRes.status, 200);
    assert.equal(db.trips.has("trip-alice-1"), false);
  });

  it("supports comments, split disputes, refunds & per-user rate-limited notifications", async () => {
    const dhruvHeaders = await authHeaders(db, "dhruv", "Dhruv");
    const dakshHeaders = await authHeaders(db, "daksh", "Daksh");

    // 1. Daksh adds a comment, edits it, then opens a dispute on exp-hist
    const addCommentRes = await expensesPost(
      makeCtx(
        db,
        new Request("https://trekko1.pages.dev/api/expenses", {
          method: "POST",
          headers: dakshHeaders,
          body: JSON.stringify({
            tripId: "trip-101",
            action: "comment",
            expenseId: "exp-hist",
            commentText: "Wait, check sleeper fare?",
          }),
        })
      )
    );
    assert.equal(addCommentRes.status, 200);
    const commentId =
      ((await addCommentRes.json()) as { trip: Trip }).trip.expenses[0]?.comments?.[0]?.id;
    assert.ok(commentId);

    const editCommentRes = await expensesPost(
      makeCtx(
        db,
        new Request("https://trekko1.pages.dev/api/expenses", {
          method: "POST",
          headers: dakshHeaders,
          body: JSON.stringify({
            tripId: "trip-101",
            action: "edit_comment",
            expenseId: "exp-hist",
            commentId,
            commentText: "Checked — AC 3-tier fare.",
          }),
        })
      )
    );
    assert.equal(editCommentRes.status, 200);
    assert.equal(
      ((await editCommentRes.json()) as { trip: Trip }).trip.expenses[0]?.comments?.[0]?.text,
      "Checked — AC 3-tier fare."
    );

    const disputeRes = await expensesPost(
      makeCtx(
        db,
        new Request("https://trekko1.pages.dev/api/expenses", {
          method: "POST",
          headers: dakshHeaders,
          body: JSON.stringify({
            tripId: "trip-101",
            action: "open_dispute",
            expenseId: "exp-hist",
            disputeReason: "My ticket was cancelled earlier",
          }),
        })
      )
    );
    assert.equal(disputeRes.status, 200);
    const disputeTrip = ((await disputeRes.json()) as { trip: Trip }).trip;
    const disputeId = disputeTrip.expenses[0]?.disputes?.[0]?.id;
    assert.ok(disputeId);
    assert.equal(disputeTrip.expenses[0]?.disputes?.[0]?.status, "open");

    const resolveRes = await expensesPost(
      makeCtx(
        db,
        new Request("https://trekko1.pages.dev/api/expenses", {
          method: "POST",
          headers: dhruvHeaders,
          body: JSON.stringify({
            tripId: "trip-101",
            action: "resolve_dispute",
            expenseId: "exp-hist",
            disputeId,
            resolutionNote: "Confirmed AC 3-tier receipt",
          }),
        })
      )
    );
    assert.equal(resolveRes.status, 200);
    assert.equal(
      ((await resolveRes.json()) as { trip: Trip }).trip.expenses[0]?.disputes?.[0]?.status,
      "resolved"
    );

    // 2. Notification per-user readByIds does not mark read for Dhruv when Daksh marks read
    const remindRes = await notificationsPost(
      makeCtx(
        db,
        new Request("https://trekko1.pages.dev/api/notifications", {
          method: "POST",
          headers: dhruvHeaders,
          body: JSON.stringify({
            tripId: "trip-101",
            action: "send_reminder",
            fromMemberId: "usr-daksh",
            toMemberId: "usr-dhruv",
            amountMinor: 50000,
          }),
        })
      )
    );
    assert.equal(remindRes.status, 200);

    // Immediate duplicate reminder within 12h rate-limited (429)
    const remindAgainRes = await notificationsPost(
      makeCtx(
        db,
        new Request("https://trekko1.pages.dev/api/notifications", {
          method: "POST",
          headers: dhruvHeaders,
          body: JSON.stringify({
            tripId: "trip-101",
            action: "send_reminder",
            fromMemberId: "usr-daksh",
            toMemberId: "usr-dhruv",
            amountMinor: 50000,
          }),
        })
      )
    );
    assert.equal(remindAgainRes.status, 429);

    // 3. Refund expense validated and persisted cleanly
    const refundRes = await expensesPost(
      makeCtx(
        db,
        new Request("https://trekko1.pages.dev/api/expenses", {
          method: "POST",
          headers: dhruvHeaders,
          body: JSON.stringify({
            tripId: "trip-101",
            action: "create",
            expense: {
              id: "exp-refund-1",
              title: "Train ticket refund",
              amountINR: 200,
              category: "train",
              subCategory: "Train",
              paidById: "usr-dhruv",
              splitType: "equal",
              splitWithIds: ["usr-dhruv", "usr-daksh"],
              payers: [{ memberId: "usr-dhruv", paidMinor: 20000 }],
              shares: [
                { memberId: "usr-dhruv", shareMinor: 10000, included: true },
                { memberId: "usr-daksh", shareMinor: 10000, included: true },
              ],
              splitMethod: "equal",
              isRefund: true,
              refundOfExpenseId: "exp-hist",
              baseCurrency: "INR",
              baseAmountMinor: 20000,
              originalCurrency: "INR",
              originalAmountMinor: 20000,
              exchangeRate: 1,
              dayNumber: 1,
              dateLabel: "11 Dec",
              idempotencyKey: "ref-key-1",
            },
          }),
        })
      )
    );
    assert.equal(refundRes.status, 201);
    const refundTrip = ((await refundRes.json()) as { trip: Trip }).trip;
    assert.equal(refundTrip.expenses.some((e) => e.id === "exp-refund-1" && e.isRefund), true);

    const markReadRes = await notificationsPost(
      makeCtx(
        db,
        new Request("https://trekko1.pages.dev/api/notifications", {
          method: "POST",
          headers: dakshHeaders,
          body: JSON.stringify({
            tripId: "trip-101",
            action: "mark_read",
          }),
        })
      )
    );
    assert.equal(markReadRes.status, 200);
    const notifTrip = ((await markReadRes.json()) as { trip: Trip }).trip;
    assert.equal(
      notifTrip.notifications?.some(
        (n) => (n.readByIds ?? []).includes("usr-daksh") && !(n.readByIds ?? []).includes("usr-dhruv")
      ),
      true
    );
  });

  it("persists non-owner multi-currency expenses, custom reimbursement exact shares, itemized bills & settlements", async () => {
    const dhruvHeaders = await authHeaders(db, "dhruv", "Dhruv");
    const nehaHeaders = await authHeaders(db, "neha", "Neha");
    const seededRow = db.trips.get("trip-101");
    assert.ok(seededRow);

    // 1. Non-owner joins trip via join code
    const joinRes = await joinPost(
      makeCtx(
        db,
        new Request("https://trekko1.pages.dev/api/trips/join", {
          method: "POST",
          headers: nehaHeaders,
          body: JSON.stringify({ code: seededRow.join_code }),
        })
      )
    );
    assert.equal(joinRes.status, 200);
    const joinTrip = ((await joinRes.json()) as { trip: Trip }).trip;
    const nehaId = joinTrip.members.find((m) => m.username === "neha")?.id;
    assert.ok(nehaId);

    // 2. Non-owner creates a USD expense on an INR trip (with explicit paidOriginalMinor)
    const usdRes = await expensesPost(
      makeCtx(
        db,
        new Request("https://trekko1.pages.dev/api/expenses", {
          method: "POST",
          headers: nehaHeaders,
          body: JSON.stringify({
            tripId: "trip-101",
            action: "create",
            expense: {
              id: "exp-usd-neha",
              title: "Airport SIM cards",
              amountINR: 2100,
              category: "other",
              subCategory: "SIM",
              paidById: nehaId,
              splitType: "equal",
              splitWithIds: [nehaId, "usr-dhruv", "usr-daksh"],
              payers: [{ memberId: nehaId, paidMinor: 210000, paidOriginalMinor: 2500 }],
              shares: [
                { memberId: nehaId, shareMinor: 70000, included: true },
                { memberId: "usr-dhruv", shareMinor: 70000, included: true },
                { memberId: "usr-daksh", shareMinor: 70000, included: true },
              ],
              splitMethod: "equal",
              baseCurrency: "INR",
              baseAmountMinor: 210000,
              originalCurrency: "USD",
              originalAmountMinor: 2500,
              exchangeRate: 84,
              dayNumber: 1,
              dateLabel: "11 Dec",
              idempotencyKey: "neha-usd-1",
            },
          }),
        })
      )
    );
    assert.equal(usdRes.status, 201);
    const usdTrip = ((await usdRes.json()) as { trip: Trip }).trip;
    const savedUsd = usdTrip.expenses.find((e) => e.id === "exp-usd-neha");
    assert.ok(savedUsd);
    assert.equal(savedUsd.originalCurrency, "USD");
    assert.equal(savedUsd.baseAmountMinor, 210000);
    assert.equal(savedUsd.payers[0]?.paidMinor, 210000);

    // Also verify legacy client payloads omitting paidOriginalMinor still succeed
    const usdFallbackRes = await expensesPost(
      makeCtx(
        db,
        new Request("https://trekko1.pages.dev/api/expenses", {
          method: "POST",
          headers: nehaHeaders,
          body: JSON.stringify({
            tripId: "trip-101",
            action: "create",
            expense: {
              id: "exp-usd-fallback",
              title: "Cafe coffee",
              amountINR: 840,
              category: "food",
              subCategory: "Coffee",
              paidById: nehaId,
              splitType: "equal",
              splitWithIds: [nehaId, "usr-dhruv"],
              payers: [{ memberId: nehaId, paidMinor: 84000 }],
              shares: [
                { memberId: nehaId, shareMinor: 42000, included: true },
                { memberId: "usr-dhruv", shareMinor: 42000, included: true },
              ],
              splitMethod: "equal",
              baseCurrency: "INR",
              baseAmountMinor: 84000,
              originalCurrency: "USD",
              originalAmountMinor: 1000,
              exchangeRate: 84,
              dayNumber: 1,
              dateLabel: "11 Dec",
              idempotencyKey: "neha-usd-2",
            },
          }),
        })
      )
    );
    assert.equal(usdFallbackRes.status, 201);

    // 3. Custom reimbursement preserves exactMinor through server validation
    const reimbCalc = calculateSplitAllocations({
      totalOriginalMinor: 50000,
      originalCurrency: "INR",
      baseCurrency: "INR",
      exchangeRate: 1,
      payers: [{ memberId: nehaId, paidOriginalMinor: 50000 }],
      participantIds: ["usr-dhruv", "usr-daksh"],
      splitMethod: "reimbursement",
      reimbursementExactOriginalByMember: {
        "usr-dhruv": 15000,
        "usr-daksh": 35000,
      },
    });
    assert.equal(reimbCalc.valid, true);
    const dhruvShare = reimbCalc.shares.find((s) => s.memberId === "usr-dhruv");
    const dakshShare = reimbCalc.shares.find((s) => s.memberId === "usr-daksh");
    assert.equal(dhruvShare?.exactMinor, 15000);
    assert.equal(dakshShare?.exactMinor, 35000);

    const reimbRes = await expensesPost(
      makeCtx(
        db,
        new Request("https://trekko1.pages.dev/api/expenses", {
          method: "POST",
          headers: nehaHeaders,
          body: JSON.stringify({
            tripId: "trip-101",
            action: "create",
            expense: {
              id: "exp-reimb-custom",
              title: "Shared cab advance",
              amountINR: 500,
              category: "transport",
              subCategory: "Cab",
              paidById: nehaId,
              splitType: "exact",
              splitWithIds: ["usr-dhruv", "usr-daksh"],
              payers: reimbCalc.payers,
              shares: reimbCalc.shares,
              splitMethod: "reimbursement",
              baseCurrency: "INR",
              baseAmountMinor: 50000,
              originalCurrency: "INR",
              originalAmountMinor: 50000,
              exchangeRate: 1,
              dayNumber: 1,
              dateLabel: "11 Dec",
              idempotencyKey: "neha-reimb-1",
            },
          }),
        })
      )
    );
    assert.equal(reimbRes.status, 201);
    const reimbSaved = ((await reimbRes.json()) as { trip: Trip }).trip.expenses.find(
      (e) => e.id === "exp-reimb-custom"
    );
    assert.ok(reimbSaved);
    assert.equal(reimbSaved.shares.find((s) => s.memberId === "usr-dhruv")?.shareMinor, 15000);
    assert.equal(reimbSaved.shares.find((s) => s.memberId === "usr-daksh")?.shareMinor, 35000);

    // 4. Itemized expense create + duplicate with fresh item IDs
    const itemBill = {
      items: [
        {
          id: "item-a1",
          name: "Veg Thali",
          quantity: 1,
          unitPriceMinor: 30000,
          discountMinor: 0,
          assignedToIds: [nehaId, "usr-dhruv"],
        },
        {
          id: "item-a2",
          name: "Masala Chai",
          quantity: 2,
          unitPriceMinor: 5000,
          discountMinor: 0,
          assignedToIds: [nehaId, "usr-daksh"],
        },
      ],
      taxMinor: 0,
      tipMinor: 0,
      serviceMinor: 0,
      deliveryMinor: 0,
      billDiscountMinor: 0,
      extraDistribution: "equal" as const,
    };
    const itemCalc = calculateSplitAllocations({
      totalOriginalMinor: 40000,
      originalCurrency: "INR",
      baseCurrency: "INR",
      exchangeRate: 1,
      payers: [{ memberId: nehaId, paidOriginalMinor: 40000 }],
      participantIds: [nehaId, "usr-dhruv", "usr-daksh"],
      splitMethod: "itemized",
      itemizedBill: itemBill,
    });
    assert.equal(itemCalc.valid, true);

    const itemRes = await expensesPost(
      makeCtx(
        db,
        new Request("https://trekko1.pages.dev/api/expenses", {
          method: "POST",
          headers: nehaHeaders,
          body: JSON.stringify({
            tripId: "trip-101",
            action: "create",
            expense: {
              id: "exp-item-orig",
              title: "Station dinner",
              amountINR: 400,
              category: "food",
              subCategory: "Dinner",
              paidById: nehaId,
              splitType: "exact",
              splitWithIds: [nehaId, "usr-dhruv", "usr-daksh"],
              payers: itemCalc.payers,
              shares: itemCalc.shares,
              splitMethod: "itemized",
              itemizedBill: itemBill,
              baseCurrency: "INR",
              baseAmountMinor: 40000,
              originalCurrency: "INR",
              originalAmountMinor: 40000,
              exchangeRate: 1,
              dayNumber: 1,
              dateLabel: "11 Dec",
              idempotencyKey: "neha-item-1",
            },
          }),
        })
      )
    );
    assert.equal(itemRes.status, 201);

    const itemDupRes = await expensesPost(
      makeCtx(
        db,
        new Request("https://trekko1.pages.dev/api/expenses", {
          method: "POST",
          headers: nehaHeaders,
          body: JSON.stringify({
            tripId: "trip-101",
            action: "create",
            expense: {
              id: "exp-item-copy",
              title: "Station dinner (Copy)",
              amountINR: 400,
              category: "food",
              subCategory: "Dinner",
              paidById: nehaId,
              splitType: "exact",
              splitWithIds: [nehaId, "usr-dhruv", "usr-daksh"],
              payers: itemCalc.payers,
              shares: itemCalc.shares,
              splitMethod: "itemized",
              itemizedBill: {
                ...itemBill,
                items: itemBill.items.map((it, idx) => ({ ...it, id: `item-copy-${idx}` })),
              },
              baseCurrency: "INR",
              baseAmountMinor: 40000,
              originalCurrency: "INR",
              originalAmountMinor: 40000,
              exchangeRate: 1,
              dayNumber: 1,
              dateLabel: "11 Dec",
              idempotencyKey: "neha-item-2",
            },
          }),
        })
      )
    );
    assert.equal(itemDupRes.status, 201);

    // 5. Dhruv settles with Neha and Neha confirms settlement
    const settleCreateRes = await settlementsPost(
      makeCtx(
        db,
        new Request("https://trekko1.pages.dev/api/settlements", {
          method: "POST",
          headers: dhruvHeaders,
          body: JSON.stringify({
            tripId: "trip-101",
            action: "create",
            settlement: {
              id: "set-dhruv-neha",
              fromMemberId: "usr-dhruv",
              toMemberId: nehaId,
              amountINR: 500,
              amountMinor: 50000,
              currency: "INR",
              baseCurrency: "INR",
              baseAmountMinor: 50000,
              exchangeRate: 1,
              method: "upi",
              dateLabel: "11 Dec",
              status: "pending_confirmation",
              createdAt: "2026-12-11T10:00:00.000Z",
              recordedById: "usr-dhruv",
              idempotencyKey: "set-dn-1",
            },
          }),
        })
      )
    );
    assert.equal(settleCreateRes.status, 201);

    const settleConfirmRes = await settlementsPost(
      makeCtx(
        db,
        new Request("https://trekko1.pages.dev/api/settlements", {
          method: "POST",
          headers: nehaHeaders,
          body: JSON.stringify({
            tripId: "trip-101",
            action: "confirm",
            settlementId: "set-dhruv-neha",
          }),
        })
      )
    );
    assert.equal(settleConfirmRes.status, 200);
    const settledTrip = ((await settleConfirmRes.json()) as { trip: Trip }).trip;
    assert.equal(
      settledTrip.settlements.find((s) => s.id === "set-dhruv-neha")?.status,
      "confirmed"
    );

    const listRes = await tripsListGet(
      makeCtx(
        db,
        new Request("https://trekko1.pages.dev/api/trips", {
          method: "GET",
          headers: nehaHeaders,
        })
      )
    );
    assert.equal(listRes.status, 200);
    const pulledTrip = ((await listRes.json()) as { trips: Trip[] }).trips.find(
      (t) => t.id === "trip-101"
    );
    assert.ok(pulledTrip);
    assert.equal(pulledTrip.expenses.some((e) => e.id === "exp-usd-neha"), true);
    assert.equal(pulledTrip.expenses.some((e) => e.id === "exp-reimb-custom"), true);
    assert.equal(pulledTrip.expenses.some((e) => e.id === "exp-item-orig"), true);
    assert.equal(pulledTrip.expenses.some((e) => e.id === "exp-item-copy"), true);
    assert.equal(
      pulledTrip.settlements.find((s) => s.id === "set-dhruv-neha")?.status,
      "confirmed"
    );
  });

  it("prevents cross-account trip adoption and duplicate members on create or self-join", async () => {
    const abcHeaders = await authHeaders(db, "abc", "Abc");
    const dhruvHeaders = await authHeaders(db, "dhruv", "Dhruv");

    // 1. Offline-queued trip owned by abc cannot be adopted by dhruv's session
    const crossCreateRes = await tripsCreatePost(
      makeCtx(
        db,
        new Request("https://trekko1.pages.dev/api/trips", {
          method: "POST",
          headers: dhruvHeaders,
          body: JSON.stringify({
            trip: {
              ...seedBaseTrip(),
              id: "trip-gir-cross",
              name: "Gir",
              joinCode: "8TC9S5",
              ownerUsername: "abc",
              ownerMemberId: "usr-abc",
              members: [
                {
                  id: "usr-abc",
                  name: "abc",
                  username: "abc",
                  initials: "AB",
                  role: "owner",
                  isSelf: true,
                  status: "active",
                },
              ],
              expenses: [],
            },
          }),
        })
      )
    );
    assert.equal(crossCreateRes.status, 403);

    // 2. Owner abc creating a solo trip deduplicates any accidental self duplicate and returns 1 member
    const soloCreateRes = await tripsCreatePost(
      makeCtx(
        db,
        new Request("https://trekko1.pages.dev/api/trips", {
          method: "POST",
          headers: abcHeaders,
          body: JSON.stringify({
            trip: {
              ...seedBaseTrip(),
              id: "trip-gir-solo",
              name: "Gir",
              joinCode: "8TC9S5",
              ownerUsername: "abc",
              ownerMemberId: "usr-abc",
              members: [
                {
                  id: "usr-abc",
                  name: "abc",
                  username: "abc",
                  initials: "AB",
                  role: "owner",
                  isSelf: true,
                  status: "active",
                },
                {
                  id: "usr-abc-dup",
                  name: "abc",
                  username: "abc",
                  initials: "AB",
                  role: "member",
                  status: "active",
                },
              ],
              expenses: [],
            },
          }),
        })
      )
    );
    assert.equal(soloCreateRes.status, 201);
    const createdSolo = ((await soloCreateRes.json()) as { trip: Trip }).trip;
    assert.equal(createdSolo.members.length, 1);

    // 3. Owner joining their own invite code does not create a second member
    const selfJoinRes = await joinPost(
      makeCtx(
        db,
        new Request("https://trekko1.pages.dev/api/trips/join", {
          method: "POST",
          headers: abcHeaders,
          body: JSON.stringify({ code: "8TC9S5", memberName: "Abc" }),
        })
      )
    );
    assert.equal(selfJoinRes.status, 200);
    const selfJoined = (await selfJoinRes.json()) as { trip: Trip; alreadyMember?: boolean };
    assert.equal(selfJoined.alreadyMember, true);
    assert.equal(selfJoined.trip.members.length, 1);
  });
});
