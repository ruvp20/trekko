import { beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { resetSchemaCacheForTests, type D1Database, type D1PreparedStatement, type PagesContext } from "../functions/api/_db.ts";
import { onRequestPost as expensesPost } from "../functions/api/expenses/index.ts";
import { onRequestPost as settlementsPost } from "../functions/api/settlements/index.ts";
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
import type { Trip } from "../src/types/trip.ts";

class InMemoryD1Mock implements D1Database {
  public trips = new Map<
    string,
    { id: string; join_code: string; owner_username?: string | null; data: string; updated_at?: string }
  >();
  public batchCallCount = 0;

  prepare(query: string): D1PreparedStatement {
    const trips = this.trips;
    let params: unknown[] = [];

    const stmt: D1PreparedStatement = {
      bind(...values: unknown[]) {
        params = values;
        return stmt;
      },
      async first<T>() {
        if (query.includes("FROM trips WHERE id = ?")) {
          const row = trips.get(String(params[0]));
          return (row as T) ?? null;
        }
        if (query.includes("join_code = ?") || query.includes("UPPER(join_code) = ?")) {
          const code = String(params[0]).toUpperCase();
          const hit = Array.from(trips.values()).find(
            (t) => t.join_code.toUpperCase() === code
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
        if (query.startsWith("INSERT INTO trips")) {
          const [id, join_code, , , owner_username, data, updated_at] = params as [
            string,
            string,
            string,
            string,
            string | null,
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
    const res = [];
    for (const st of statements) {
      await st.run();
      res.push({ success: true });
    }
    return res;
  }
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

  it("adds joined member cleanly without retroactively splitting historical expenses", async () => {
    const req = new Request("https://trekko1.pages.dev/api/trips/join", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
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
    // 1. Unauthorized non-member rejected (403)
    const unauthReq = new Request("https://trekko1.pages.dev/api/expenses", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-trekko-user": "intruder",
      },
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

    const res1 = await expensesPost(
      makeCtx(
        db,
        new Request("https://trekko1.pages.dev/api/expenses", {
          method: "POST",
          headers: { "Content-Type": "application/json", "x-trekko-user": "dhruv" },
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
          headers: { "Content-Type": "application/json", "x-trekko-user": "dhruv" },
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
          headers: { "Content-Type": "application/json", "x-trekko-user": "dhruv" },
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

    // 4. Private personal expense hidden when Daksh fetches the trip
    const getDaksh = await tripGet(
      makeCtx(
        db,
        new Request("https://trekko1.pages.dev/api/trips/trip-101", {
          headers: { "x-trekko-user": "daksh" },
        }),
        { id: "trip-101" }
      )
    );
    const dakshTrip = ((await getDaksh.json()) as { trip: Trip }).trip;
    assert.equal(dakshTrip.expenses.some((e) => e.id === "exp-new-1"), false);
  });

  it("handles settlement idempotency & explicit two-step confirmation", async () => {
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
        idempotencyKey: "stl-key-1",
        createdById: "usr-daksh",
      },
    };

    const r1 = await settlementsPost(
      makeCtx(
        db,
        new Request("https://trekko1.pages.dev/api/settlements", {
          method: "POST",
          headers: { "Content-Type": "application/json", "x-trekko-user": "daksh" },
          body: JSON.stringify(settlePayload),
        })
      )
    );
    assert.equal(r1.status, 201);

    // Duplicate retry returns same settlement without creating two records
    const rDup = await settlementsPost(
      makeCtx(
        db,
        new Request("https://trekko1.pages.dev/api/settlements", {
          method: "POST",
          headers: { "Content-Type": "application/json", "x-trekko-user": "daksh" },
          body: JSON.stringify({
            ...settlePayload,
            settlement: { ...settlePayload.settlement, id: "stl-test-2" },
          }),
        })
      )
    );
    assert.equal(rDup.status, 200);
    assert.equal(((await rDup.json()) as { trip: Trip }).trip.settlements?.length, 1);

    // Explicit confirm
    const rConfirm = await settlementsPost(
      makeCtx(
        db,
        new Request("https://trekko1.pages.dev/api/settlements", {
          method: "POST",
          headers: { "Content-Type": "application/json", "x-trekko-user": "dhruv" },
          body: JSON.stringify({
            tripId: "trip-101",
            action: "confirm",
            settlementId: "stl-test-1",
          }),
        })
      )
    );
    assert.equal(rConfirm.status, 200);
    const confirmedTrip = ((await rConfirm.json()) as { trip: Trip }).trip;
    assert.equal(confirmedTrip.settlements?.[0]?.status, "confirmed");
  });

  it("enforces RBAC, workspace isolation, alphanumeric invite codes & live member visibility", async () => {
    // 1. Alice creates a trip with an alphanumeric 6-character code
    const createAliceReq = new Request("https://trekko1.pages.dev/api/trips", {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-trekko-user": "alice" },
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

    // 2. Unauthenticated GET /api/trips is rejected (401)
    const unauthList = await tripsListGet(
      makeCtx(db, new Request("https://trekko1.pages.dev/api/trips"))
    );
    assert.equal(unauthList.status, 401);

    // 3. Outsider Bob cannot see Alice's trip or Dhruv's trip in his workspace, nor fetch by ID
    const bobListBefore = await tripsListGet(
      makeCtx(
        db,
        new Request("https://trekko1.pages.dev/api/trips", {
          headers: { "x-trekko-user": "bob" },
        })
      )
    );
    assert.equal(bobListBefore.status, 200);
    assert.equal(((await bobListBefore.json()) as { trips: Trip[] }).trips.length, 0);

    const bobDirectGet = await tripGet(
      makeCtx(
        db,
        new Request("https://trekko1.pages.dev/api/trips/trip-alice-1", {
          headers: { "x-trekko-user": "bob" },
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
          headers: { "Content-Type": "application/json", "x-trekko-user": "bob" },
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
          headers: { "x-trekko-user": "alice" },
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
          headers: { "x-trekko-user": "bob" },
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
          headers: { "Content-Type": "application/json", "x-trekko-user": "bob" },
          body: JSON.stringify({
            trip: { ...bobJoinedBody.trip, joinCode: "HACK99" },
          }),
        }),
        { id: "trip-alice-1" }
      )
    );
    assert.equal(bobEditCodeRes.status, 403);

    // 7. Owner Alice CAN delete her trip cleanly (200)
    const aliceDeleteRes = await tripDelete(
      makeCtx(
        db,
        new Request("https://trekko1.pages.dev/api/trips/trip-alice-1", {
          method: "DELETE",
          headers: { "x-trekko-user": "alice" },
        }),
        { id: "trip-alice-1" }
      )
    );
    assert.equal(aliceDeleteRes.status, 200);
    assert.equal(db.trips.has("trip-alice-1"), false);
  });
});
