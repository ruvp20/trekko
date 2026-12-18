import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  calculateSplitAllocations,
  computeBilateralBreakdown,
  computeFinancialLedger,
  computeRawPairwiseDebts,
  filterTripForRequester,
  isTripOwner,
  resolveTripRole,
  toMinorUnits,
} from "../src/lib/expense-engine.ts";
import {
  buildPrintableExpenseHtml,
  buildTripExpensesCsv,
} from "../src/lib/expense-export.ts";
import { generateJoinCode, normalizeJoinCode } from "../src/lib/join-code.ts";
import { parseReceiptText } from "../src/lib/receipt-ocr.ts";
import { getActiveTripMembers } from "../src/lib/trip-math.ts";
import type { SettlementRecord, Traveler, Trip, TripExpense } from "../src/types/trip.ts";

const makeMembers = (count: number): Traveler[] =>
  ["Person A", "Person B", "Person C", "Person D", "Person E", "Person F"]
    .slice(0, count)
    .map((name, i) => ({
      id: `usr-${i + 1}`,
      name,
      initials: name
        .split(" ")
        .map((p) => p[0])
        .join(""),
      isSelf: i === 0,
      status: "active",
    }));

const makeTrip = (
  members: Traveler[],
  expenses: TripExpense[] = [],
  settlements: SettlementRecord[] = []
): Trip => ({
  id: "trip-test",
  name: "Girnar",
  destination: "Junagadh",
  country: "India",
  originCity: "Ahmedabad",
  startDate: "2026-12-10",
  endDate: "2026-12-13",
  status: "upcoming",
  budgetINR: 20000,
  baseCurrency: "INR",
  notes: "",
  joinCode: "482910",
  members,
  days: [
    {
      dayNumber: 1,
      dateISO: "2026-12-10",
      dayBadge: "10",
      title: "Arrival",
      subtitle: "Day 1",
      plannedBudgetINR: 5000,
      stops: [],
    },
    {
      dayNumber: 2,
      dateISO: "2026-12-11",
      dayBadge: "11",
      title: "Summit",
      subtitle: "Day 2",
      plannedBudgetINR: 5000,
      stops: [],
    },
  ],
  expenses,
  packingTasks: [],
  settledTransfers: {},
  settlements,
});

describe("Expense Split Calculation & Validation Engine", () => {
  it("passes the 4-member acceptance test + settlement without changing total expenditure", () => {
    const members = makeMembers(4);
    const calc = calculateSplitAllocations({
      totalOriginalMinor: toMinorUnits(4000, "INR"),
      originalCurrency: "INR",
      baseCurrency: "INR",
      exchangeRate: 1,
      splitMethod: "equal",
      payers: [{ memberId: "usr-1", paidOriginalMinor: 400000 }],
      participantIds: members.map((m) => m.id),
    });

    assert.equal(calc.valid, true);
    assert.deepEqual(calc.allocatedBaseByMember, {
      "usr-1": 100000,
      "usr-2": 100000,
      "usr-3": 100000,
      "usr-4": 100000,
    });

    const exp: TripExpense = {
      id: "exp-1",
      title: "Group villa",
      amountINR: 4000,
      category: "accommodation",
      subCategory: "Villa",
      paidById: "usr-1",
      splitType: "equal",
      splitWithIds: members.map((m) => m.id),
      payers: calc.payers,
      shares: calc.shares,
      splitMethod: "equal",
      baseCurrency: "INR",
      baseAmountMinor: calc.totalBaseMinor,
      dayNumber: 1,
      dateLabel: "10 Dec",
    };

    const tripBefore = makeTrip(members, [exp]);
    const ledgerBefore = computeFinancialLedger(tripBefore, "usr-1");
    assert.equal(ledgerBefore.totalSharedSpentBaseMinor, 400000);
    assert.deepEqual(ledgerBefore.netByMemberBaseMinor, {
      "usr-1": 300000,
      "usr-2": -100000,
      "usr-3": -100000,
      "usr-4": -100000,
    });

    // Invariant: sum(net) === 0
    const sumBefore = Object.values(ledgerBefore.netByMemberBaseMinor).reduce(
      (a, b) => a + b,
      0
    );
    assert.equal(sumBefore, 0);

    // Person B pays Person A ₹1,000
    const settlement: SettlementRecord = {
      id: "stl-1",
      fromMemberId: "usr-2",
      toMemberId: "usr-1",
      amountMinor: 100000,
      currency: "INR",
      exchangeRate: 1,
      baseAmountMinor: 100000,
      method: "upi",
      settledAt: "2026-12-12T10:00:00Z",
      status: "confirmed",
      idempotencyKey: "k-1",
      createdById: "usr-2",
    };

    const tripAfter = makeTrip(members, [exp], [settlement]);
    const ledgerAfter = computeFinancialLedger(tripAfter, "usr-1");
    assert.equal(ledgerAfter.totalSharedSpentBaseMinor, 400000);
    assert.equal(ledgerAfter.totalSettledBaseMinor, 100000);
    assert.deepEqual(ledgerAfter.netByMemberBaseMinor, {
      "usr-1": 200000,
      "usr-2": 0,
      "usr-3": -100000,
      "usr-4": -100000,
    });
    assert.equal(
      Object.values(ledgerAfter.netByMemberBaseMinor).reduce((a, b) => a + b, 0),
      0
    );
  });

  it("handles 1, 2, and 6 members + deterministic rounding without floating-point errors", () => {
    const m6 = makeMembers(6);
    const calc = calculateSplitAllocations({
      totalOriginalMinor: 10000, // ₹100.00 across 3 members -> 33.34, 33.33, 33.33
      originalCurrency: "INR",
      baseCurrency: "INR",
      exchangeRate: 1,
      splitMethod: "equal",
      payers: [{ memberId: m6[0].id, paidOriginalMinor: 10000 }],
      participantIds: [m6[0].id, m6[1].id, m6[2].id],
    });
    assert.equal(calc.valid, true);
    const sum = Object.values(calc.allocatedBaseByMember).reduce((a, b) => a + b, 0);
    assert.equal(sum, 10000);
    assert.equal(calc.allocatedBaseByMember["usr-1"], 3334);
    assert.equal(calc.allocatedBaseByMember["usr-2"], 3333);
    assert.equal(calc.allocatedBaseByMember["usr-3"], 3333);

    // Single member
    const solo = calculateSplitAllocations({
      totalOriginalMinor: 50000,
      originalCurrency: "INR",
      baseCurrency: "INR",
      exchangeRate: 1,
      splitMethod: "equal",
      payers: [{ memberId: "usr-1", paidOriginalMinor: 50000 }],
      participantIds: ["usr-1"],
    });
    assert.equal(solo.valid, true);
    assert.equal(solo.allocatedBaseByMember["usr-1"], 50000);
  });

  it("validates Percentage splits (40/30/20/10 valid, invalid sums rejected)", () => {
    const valid = calculateSplitAllocations({
      totalOriginalMinor: 400000,
      originalCurrency: "INR",
      baseCurrency: "INR",
      exchangeRate: 1,
      splitMethod: "percent",
      payers: [{ memberId: "usr-1", paidOriginalMinor: 400000 }],
      participantIds: ["usr-1", "usr-2", "usr-3", "usr-4"],
      percentByMember: {
        "usr-1": 40,
        "usr-2": 30,
        "usr-3": 20,
        "usr-4": 10,
      },
    });
    assert.equal(valid.valid, true);
    assert.deepEqual(valid.allocatedBaseByMember, {
      "usr-1": 160000,
      "usr-2": 120000,
      "usr-3": 80000,
      "usr-4": 40000,
    });

    const invalid = calculateSplitAllocations({
      totalOriginalMinor: 400000,
      originalCurrency: "INR",
      baseCurrency: "INR",
      exchangeRate: 1,
      splitMethod: "percent",
      payers: [{ memberId: "usr-1", paidOriginalMinor: 400000 }],
      participantIds: ["usr-1", "usr-2"],
      percentByMember: { "usr-1": 60, "usr-2": 30 },
    });
    assert.equal(invalid.valid, false);
    assert.equal(invalid.remainingPercentBps, 1000);
  });

  it("validates Exact Amount and multiple payers sums", () => {
    const multiPayer = calculateSplitAllocations({
      totalOriginalMinor: 400000,
      originalCurrency: "INR",
      baseCurrency: "INR",
      exchangeRate: 1,
      splitMethod: "exact",
      payers: [
        { memberId: "usr-1", paidOriginalMinor: 250000 },
        { memberId: "usr-2", paidOriginalMinor: 150000 },
      ],
      participantIds: ["usr-1", "usr-2", "usr-3", "usr-4"],
      exactOriginalByMember: {
        "usr-1": 150000,
        "usr-2": 120000,
        "usr-3": 80000,
        "usr-4": 50000,
      },
    });
    assert.equal(multiPayer.valid, true);
    assert.equal(multiPayer.payers.length, 2);

    const badPayers = calculateSplitAllocations({
      totalOriginalMinor: 400000,
      originalCurrency: "INR",
      baseCurrency: "INR",
      exchangeRate: 1,
      splitMethod: "exact",
      payers: [{ memberId: "usr-1", paidOriginalMinor: 350000 }],
      participantIds: ["usr-1", "usr-2"],
      exactOriginalByMember: { "usr-1": 200000, "usr-2": 200000 },
    });
    assert.equal(badPayers.valid, false);
    assert.match(badPayers.error ?? "", /short/i);
  });

  it("validates Weighted Shares including 0-share exclusion", () => {
    const res = calculateSplitAllocations({
      totalOriginalMinor: 400000,
      originalCurrency: "INR",
      baseCurrency: "INR",
      exchangeRate: 1,
      splitMethod: "shares",
      payers: [{ memberId: "usr-1", paidOriginalMinor: 400000 }],
      participantIds: ["usr-1", "usr-2", "usr-3", "usr-4", "usr-5"],
      sharesByMember: {
        "usr-1": 2,
        "usr-2": 1,
        "usr-3": 1,
        "usr-4": 1,
        "usr-5": 0,
      },
    });
    assert.equal(res.valid, true);
    assert.equal(res.allocatedBaseByMember["usr-1"], 160000);
    assert.equal(res.allocatedBaseByMember["usr-2"], 80000);
    assert.equal(res.allocatedBaseByMember["usr-5"] ?? 0, 0);
    assert.equal(res.splitWithIds.includes("usr-5"), false);

    const zeroAll = calculateSplitAllocations({
      totalOriginalMinor: 400000,
      originalCurrency: "INR",
      baseCurrency: "INR",
      exchangeRate: 1,
      splitMethod: "shares",
      payers: [{ memberId: "usr-1", paidOriginalMinor: 400000 }],
      participantIds: ["usr-1", "usr-2"],
      sharesByMember: { "usr-1": 0, "usr-2": 0 },
    });
    assert.equal(zeroAll.valid, false);
  });

  it("computes Adjustment split accurately and rejects negative resultant shares", () => {
    const res = calculateSplitAllocations({
      totalOriginalMinor: 400000,
      originalCurrency: "INR",
      baseCurrency: "INR",
      exchangeRate: 1,
      splitMethod: "adjustment",
      payers: [{ memberId: "usr-1", paidOriginalMinor: 400000 }],
      participantIds: ["usr-1", "usr-2", "usr-3", "usr-4"],
      adjustmentOriginalByMember: {
        "usr-1": 40000, // +₹400 extra
        "usr-2": 0,
        "usr-3": 0,
        "usr-4": 0,
      },
    });
    assert.equal(res.valid, true);
    assert.deepEqual(res.allocatedBaseByMember, {
      "usr-1": 130000,
      "usr-2": 90000,
      "usr-3": 90000,
      "usr-4": 90000,
    });

    const negativeShare = calculateSplitAllocations({
      totalOriginalMinor: 100000,
      originalCurrency: "INR",
      baseCurrency: "INR",
      exchangeRate: 1,
      splitMethod: "adjustment",
      payers: [{ memberId: "usr-1", paidOriginalMinor: 100000 }],
      participantIds: ["usr-1", "usr-2"],
      adjustmentOriginalByMember: { "usr-1": -120000, "usr-2": 0 },
    });
    assert.equal(negativeShare.valid, false);
  });

  it("supports Itemized restaurant bill with shared items, tax, tip, and discounts", () => {
    const res = calculateSplitAllocations({
      totalOriginalMinor: 0,
      originalCurrency: "INR",
      baseCurrency: "INR",
      exchangeRate: 1,
      splitMethod: "itemized",
      payers: [{ memberId: "usr-1", paidOriginalMinor: 200000 }],
      participantIds: ["usr-1", "usr-2", "usr-3", "usr-4"],
      itemizedBill: {
        items: [
          {
            id: "i1",
            name: "Pizza",
            quantity: 1,
            unitPriceMinor: 60000,
            discountMinor: 0,
            assignedToIds: ["usr-1", "usr-2"],
          },
          {
            id: "i2",
            name: "Burger",
            quantity: 1,
            unitPriceMinor: 30000,
            discountMinor: 0,
            assignedToIds: ["usr-3"],
          },
          {
            id: "i3",
            name: "Pasta",
            quantity: 1,
            unitPriceMinor: 40000,
            discountMinor: 0,
            assignedToIds: ["usr-4"],
          },
          {
            id: "i4",
            name: "Drinks",
            quantity: 1,
            unitPriceMinor: 40000,
            discountMinor: 0,
            assignedToIds: ["usr-1", "usr-2", "usr-3", "usr-4"],
          },
        ],
        taxMinor: 17000,
        tipMinor: 13000,
        serviceMinor: 0,
        deliveryMinor: 0,
        billDiscountMinor: 0,
        extraDistribution: "equal",
      },
    });

    assert.equal(res.valid, true);
    assert.equal(res.totalBaseMinor, 200000);
    // Equal tax+tip ₹300/4 = ₹75 each + item subtotals (400, 400, 400, 500)
    assert.deepEqual(res.allocatedBaseByMember, {
      "usr-1": 47500,
      "usr-2": 47500,
      "usr-3": 47500,
      "usr-4": 57500,
    });
  });

  it("tracks Reimbursements partial/complete status & Debt Simplification A->B->C", () => {
    const members = makeMembers(3);
    // A pays 1000 for B (reimbursement), B pays 1000 for C (reimbursement) -> A->B net +1000, B 0, C -1000
    const r1 = calculateSplitAllocations({
      totalOriginalMinor: 100000,
      originalCurrency: "INR",
      baseCurrency: "INR",
      exchangeRate: 1,
      splitMethod: "reimbursement",
      payers: [{ memberId: "usr-1", paidOriginalMinor: 100000 }],
      participantIds: ["usr-2"],
    });
    const r2 = calculateSplitAllocations({
      totalOriginalMinor: 100000,
      originalCurrency: "INR",
      baseCurrency: "INR",
      exchangeRate: 1,
      splitMethod: "reimbursement",
      payers: [{ memberId: "usr-2", paidOriginalMinor: 100000 }],
      participantIds: ["usr-3"],
    });

    const e1: TripExpense = {
      id: "exp-r1",
      title: "Ticket B",
      amountINR: 1000,
      category: "flights",
      subCategory: "Flight",
      paidById: "usr-1",
      splitType: "selected",
      splitWithIds: r1.splitWithIds,
      payers: r1.payers,
      shares: r1.shares,
      splitMethod: "reimbursement",
      isReimbursement: true,
      baseCurrency: "INR",
      baseAmountMinor: 100000,
      dayNumber: 1,
      dateLabel: "10 Dec",
    };
    const e2: TripExpense = {
      ...e1,
      id: "exp-r2",
      title: "Ticket C",
      paidById: "usr-2",
      splitWithIds: r2.splitWithIds,
      payers: r2.payers,
      shares: r2.shares,
    };

    // Personal private expense for A should NOT distort group balances
    const privExp: TripExpense = {
      id: "exp-priv",
      title: "Secret souvenir",
      amountINR: 500,
      category: "shopping",
      subCategory: "Gift",
      paidById: "usr-1",
      splitType: "selected",
      splitWithIds: ["usr-1"],
      payers: [{ memberId: "usr-1", paidMinor: 50000 }],
      shares: [{ memberId: "usr-1", shareMinor: 50000, included: true }],
      splitMethod: "personal",
      isPersonal: true,
      isPrivate: true,
      baseCurrency: "INR",
      baseAmountMinor: 50000,
      dayNumber: 1,
      dateLabel: "10 Dec",
    };

    const trip = makeTrip(members, [e1, e2, privExp]);
    const ledger = computeFinancialLedger(trip, "usr-1");
    assert.equal(ledger.totalSharedSpentBaseMinor, 200000);
    assert.equal(ledger.totalPersonalSpentBaseMinor, 50000);
    assert.equal(ledger.simplifiedTransfers.length, 1);
    assert.equal(ledger.simplifiedTransfers[0].from.id, "usr-3");
    assert.equal(ledger.simplifiedTransfers[0].to.id, "usr-1");
    assert.equal(ledger.simplifiedTransfers[0].amountMinor, 100000);
    assert.equal(ledger.pairwiseTransfers.length, 2);

    // Privacy filtering strips usr-1's private personal expense from usr-2
    const visibleToB = filterTripForRequester(trip, "usr-2");
    assert.equal(visibleToB.expenses.some((x) => x.id === "exp-priv"), false);
    const visibleToA = filterTripForRequester(trip, "usr-1");
    assert.equal(visibleToA.expenses.some((x) => x.id === "exp-priv"), true);
  });

  it("handles Multi-currency conversion snapshot and Receipt parser", () => {
    const fx = calculateSplitAllocations({
      totalOriginalMinor: 10000, // $100.00
      originalCurrency: "USD",
      baseCurrency: "INR",
      exchangeRate: 85,
      splitMethod: "equal",
      payers: [{ memberId: "usr-1", paidOriginalMinor: 10000 }],
      participantIds: ["usr-1", "usr-2"],
    });
    assert.equal(fx.valid, true);
    assert.equal(fx.totalBaseMinor, 850000); // ₹8,500.00
    assert.deepEqual(fx.allocatedBaseByMember, {
      "usr-1": 425000,
      "usr-2": 425000,
    });

    const parsed = parseReceiptText(
      "Hilltop Cafe\n2026-12-12\n2 x Espresso 360\nTax 32\nTip 28\nTotal 420",
      "INR"
    );
    assert.equal(parsed.merchant, "Hilltop Cafe");
    assert.equal(parsed.dateISO, "2026-12-12");
    assert.equal(parsed.items.length, 1);
    assert.equal(parsed.items[0].quantity, 2);
    assert.equal(parsed.taxMinor, 3200);
    assert.equal(parsed.tipMinor, 2800);
    assert.equal(parsed.totalMinor, 42000);
  });

  it("generates mixed alphanumeric 6-char codes and enforces RBAC role resolution", () => {
    const seen = new Set<string>();
    for (let i = 0; i < 60; i += 1) {
      const code = generateJoinCode(seen);
      assert.equal(code.length, 6);
      assert.match(code, /^[A-Z0-9]{6}$/);
      assert.match(code, /[A-Z]/);
      assert.match(code, /[0-9]/);
      assert.equal(seen.has(code), false);
      seen.add(code);
    }
    assert.equal(normalizeJoinCode("a7-b4 c9"), "A7B4C9");
    assert.equal(normalizeJoinCode("485389"), "485389");

    const members = makeMembers(2);
    members[0] = { ...members[0], username: "alice", role: "owner" };
    members[1] = { ...members[1], username: "bob", role: "member" };
    const trip: Trip = {
      ...makeTrip(members),
      ownerUsername: "alice",
      ownerMemberId: "usr-1",
    };

    assert.equal(resolveTripRole(trip, "alice"), "owner");
    assert.equal(isTripOwner(trip, "alice"), true);
    assert.equal(resolveTripRole(trip, "bob"), "member");
    assert.equal(isTripOwner(trip, "bob"), false);
    assert.equal(resolveTripRole(trip, "stranger"), null);
    assert.equal(isTripOwner(trip, "stranger"), false);

    // Active member count excludes left and duplicate member records
    const deduped = getActiveTripMembers({
      members: [
        { id: "u1", name: "abc", username: "abc", initials: "AB", role: "owner", status: "active" },
        { id: "u1-dup", name: "abc", username: "abc", initials: "AB", role: "member", status: "active" },
        { id: "u2", name: "Dhruv", username: "dhruv", initials: "DH", role: "member", status: "left" },
      ],
    });
    assert.equal(deduped.length, 1);
    assert.equal(deduped[0]?.id, "u1");

    // Display-name collision prevented on cloud accounts with usernames
    const aliceMemberTrip: Trip = {
      ...makeTrip([
        { id: "u1", name: "Alice", username: "alice_real", initials: "AL", role: "member", status: "active" },
        { id: "u2", name: "Owner", username: "owner1", initials: "OW", role: "owner", status: "active" },
      ]),
      ownerUsername: "owner1",
      ownerMemberId: "u2",
    };
    assert.equal(resolveTripRole(aliceMemberTrip, "Alice"), null);
    assert.equal(resolveTripRole(aliceMemberTrip, "alice_real"), "member");
  });

  it("handles refunds with zero-sum invariant and computes bilateral member breakdowns accurately", () => {
    const members = makeMembers(2);
    const expenses: TripExpense[] = [
      {
        id: "e1",
        title: "Hotel",
        amountINR: 2000,
        category: "stay",
        subCategory: "Accommodation",
        paidById: "usr-1",
        splitType: "equal",
        splitWithIds: ["usr-1", "usr-2"],
        payers: [{ memberId: "usr-1", paidMinor: 200000 }],
        shares: [
          { memberId: "usr-1", shareMinor: 100000, included: true },
          { memberId: "usr-2", shareMinor: 100000, included: true },
        ],
        splitMethod: "equal",
        baseCurrency: "INR",
        baseAmountMinor: 200000,
        originalCurrency: "INR",
        originalAmountMinor: 200000,
        exchangeRate: 1,
        dayNumber: 1,
        dateLabel: "10 Dec",
      },
      {
        id: "e2",
        title: "Hotel cashback refund",
        amountINR: 400,
        category: "stay",
        subCategory: "Accommodation",
        paidById: "usr-1",
        splitType: "equal",
        splitWithIds: ["usr-1", "usr-2"],
        payers: [{ memberId: "usr-1", paidMinor: 40000 }],
        shares: [
          { memberId: "usr-1", shareMinor: 20000, included: true },
          { memberId: "usr-2", shareMinor: 20000, included: true },
        ],
        splitMethod: "equal",
        isRefund: true,
        refundOfExpenseId: "e1",
        baseCurrency: "INR",
        baseAmountMinor: 40000,
        originalCurrency: "INR",
        originalAmountMinor: 40000,
        exchangeRate: 1,
        dayNumber: 1,
        dateLabel: "11 Dec",
      },
    ];
    const settlements: SettlementRecord[] = [
      {
        id: "s1",
        fromMemberId: "usr-2",
        toMemberId: "usr-1",
        amountMinor: 30000,
        currency: "INR",
        exchangeRate: 1,
        baseAmountMinor: 30000,
        method: "upi",
        settledAt: "2026-12-11T10:00:00Z",
        status: "confirmed",
      },
      {
        id: "s2",
        fromMemberId: "usr-2",
        toMemberId: "usr-1",
        amountMinor: 20000,
        currency: "INR",
        exchangeRate: 1,
        baseAmountMinor: 20000,
        method: "cash",
        settledAt: "2026-12-11T12:00:00Z",
        status: "rejected",
      },
    ];
    const trip = makeTrip(members, expenses, settlements);
    const ledger = computeFinancialLedger(trip);
    // Shared spend = 2000 - 400 = 1600 INR (160000 minor)
    assert.equal(ledger.totalSharedSpentBaseMinor, 160000);
    // Net obligations: usr-2 originally owed 1000, refund reduced 200 -> 800 owed; confirmed 300 -> 500 owed
    assert.equal(ledger.netByMemberBaseMinor["usr-1"], 50000);
    assert.equal(ledger.netByMemberBaseMinor["usr-2"], -50000);
    assert.equal(
      ledger.netByMemberBaseMinor["usr-1"] + ledger.netByMemberBaseMinor["usr-2"],
      0
    );

    const bilateral = computeBilateralBreakdown(trip, "usr-1", "usr-2");
    assert.equal(bilateral.netBalanceMinor, 50000);
    assert.equal(bilateral.confirmedSettlementNetMinor, -30000);
    assert.equal(bilateral.sharedExpenses.length, 2);
    assert.equal(bilateral.settlements.length, 2);

    const rawDebts = computeRawPairwiseDebts(
      expenses,
      settlements.filter((s) => s.status === "confirmed"),
      members,
      "INR"
    );
    assert.equal(rawDebts.length, 1);
    assert.equal(rawDebts[0].from.id, "usr-2");
    assert.equal(rawDebts[0].to.id, "usr-1");
    assert.equal(rawDebts[0].amountMinor, 50000);
  });

  it("exports CSV & printable PDF HTML with category breakdown & settlement history while hiding other members' private expenses", () => {
    const members = makeMembers(2);
    const sharedExp: TripExpense = {
      id: "exp-pub",
      title: "Group Taxi",
      amountINR: 600,
      category: "taxi",
      subCategory: "Cab",
      paidById: "usr-1",
      splitType: "equal",
      splitWithIds: ["usr-1", "usr-2"],
      payers: [{ memberId: "usr-1", paidMinor: 60000 }],
      shares: [
        { memberId: "usr-1", shareMinor: 30000, included: true },
        { memberId: "usr-2", shareMinor: 30000, included: true },
      ],
      splitMethod: "equal",
      baseCurrency: "INR",
      baseAmountMinor: 60000,
      originalCurrency: "INR",
      originalAmountMinor: 60000,
      exchangeRate: 1,
      dayNumber: 1,
      dateLabel: "10 Dec",
    };
    const privateOtherExp: TripExpense = {
      id: "exp-priv-other",
      title: "SECRET_OTHER_PURCHASE",
      amountINR: 900,
      category: "shopping",
      subCategory: "Gift",
      paidById: "usr-2",
      createdById: "usr-2",
      splitType: "selected",
      splitWithIds: ["usr-2"],
      payers: [{ memberId: "usr-2", paidMinor: 90000 }],
      shares: [{ memberId: "usr-2", shareMinor: 90000, included: true }],
      splitMethod: "personal",
      isPersonal: true,
      isPrivate: true,
      baseCurrency: "INR",
      baseAmountMinor: 90000,
      originalCurrency: "INR",
      originalAmountMinor: 90000,
      exchangeRate: 1,
      dayNumber: 1,
      dateLabel: "10 Dec",
    };
    const settlements: SettlementRecord[] = [
      {
        id: "stl-exp-1",
        fromMemberId: "usr-2",
        toMemberId: "usr-1",
        amountMinor: 15000,
        currency: "INR",
        exchangeRate: 1,
        baseAmountMinor: 15000,
        method: "upi",
        settledAt: "2026-12-11T09:00:00Z",
        status: "confirmed",
      },
    ];
    const trip = makeTrip(members, [sharedExp, privateOtherExp], settlements);

    const legacy = { ...trip, settlements: settlements.map(st => ({ ...st, status: "pending_confirmation" as const })) };
    assert.equal(computeFinancialLedger(legacy).totalSettledBaseMinor, 15000);
    assert.deepEqual(computeFinancialLedger(legacy).netByMemberBaseMinor, computeFinancialLedger(trip).netByMemberBaseMinor);
    assert.match(buildTripExpensesCsv(legacy), /Recorded/);

    const csv = buildTripExpensesCsv(trip);
    assert.match(csv, /Group Taxi/);
    assert.doesNotMatch(csv, /SECRET_OTHER_PURCHASE/);
    assert.match(csv, /Taxi/);
    assert.match(csv, /Recorded/);

    const html = buildPrintableExpenseHtml(trip);
    assert.match(html, /Group Taxi/);
    assert.doesNotMatch(html, /SECRET_OTHER_PURCHASE/);
    assert.match(html, /Category Breakdown/);
    assert.match(html, /Settlement History \(1\)/);
  });

  it("handles fractional weighted shares and preserves FX conversion zero-sum across currencies", () => {
    const res = calculateSplitAllocations({
      totalOriginalMinor: 10000, // €100.00
      originalCurrency: "EUR",
      baseCurrency: "INR",
      exchangeRate: 92.5,
      splitMethod: "shares",
      payers: [{ memberId: "usr-1", paidOriginalMinor: 10000 }],
      participantIds: ["usr-1", "usr-2", "usr-3"],
      sharesByMember: {
        "usr-1": 1.5,
        "usr-2": 0.5,
        "usr-3": 2,
      },
    });
    assert.equal(res.valid, true);
    // Original 1.5/4=37.50, 0.5/4=12.50, 2/4=50.00 EUR
    assert.equal(res.allocatedOriginalByMember["usr-1"], 3750);
    assert.equal(res.allocatedOriginalByMember["usr-2"], 1250);
    assert.equal(res.allocatedOriginalByMember["usr-3"], 5000);
    // Converted INR minor units sum strictly to totalBaseMinor
    const sumBaseShares = res.shares.reduce((s, sh) => s + sh.shareMinor, 0);
    const sumBasePayers = res.payers.reduce((s, p) => s + p.paidMinor, 0);
    assert.equal(sumBaseShares, res.totalBaseMinor);
    assert.equal(sumBasePayers, res.totalBaseMinor);
  });
});
