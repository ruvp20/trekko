import {
  calculateSplitAllocations,
  legacySplitTypeFromMethod,
  normalizeExpenseRecord,
} from "../../../src/lib/expense-engine";
import type {
  ExpenseActivityEntry,
  TripExpense,
  TripNotification,
} from "../../../src/types/trip";
import {
  ensureSchema,
  errorResponse,
  extractRequesterIdentity,
  isAuthorizedTripMember,
  jsonResponse,
  parseStoredTrip,
  persistTripTransaction,
  type PagesContext,
} from "../_db";

export async function onRequestPost(context: PagesContext): Promise<Response> {
  if (!context.env.DB) {
    return errorResponse("D1 database binding (DB) is not configured.", 500);
  }
  try {
    await ensureSchema(context.env.DB);
    const body = (await context.request.json()) as {
      tripId?: string;
      action?: "create" | "update" | "delete" | "comment";
      expense?: TripExpense;
      expenseId?: string;
      expectedVersion?: number;
      commentText?: string;
    };

    if (!body?.tripId) {
      return errorResponse("Missing tripId.", 400);
    }

    const row = await context.env.DB.prepare("SELECT data FROM trips WHERE id = ?")
      .bind(body.tripId)
      .first<{ data: string }>();

    if (!row) return errorResponse("Trip not found.", 404);
    const trip = parseStoredTrip(row.data);
    if (!trip) return errorResponse("Corrupted trip payload.", 500);

    const requester = extractRequesterIdentity(context.request);
    if (!requester || !isAuthorizedTripMember(trip, requester)) {
      return errorResponse("Only active trip members can update expenses.", 403);
    }

    const now = new Date().toISOString();
    const actor =
      trip.members.find(
        (m) =>
          requester &&
          (m.id.toLowerCase() === requester.toLowerCase() ||
            m.username?.toLowerCase() === requester.toLowerCase())
      ) ?? trip.members[0];
    const actorId = actor?.id ?? requester ?? "usr-self";
    const actorName = actor?.name ?? "Traveler";

    if (body.action === "delete") {
      const target = trip.expenses.find((e) => e.id === body.expenseId);
      if (!target) return errorResponse("Expense not found.", 404);
      if (target.isPrivate && target.createdById !== actorId && target.paidById !== actorId) {
        return errorResponse("Forbidden: private expense belongs to another member.", 403);
      }
      const log: ExpenseActivityEntry = {
        id: `act-${Date.now()}`,
        action: "expense_deleted",
        actorId,
        actorName,
        summary: `Deleted “${target.title}”`,
        expenseId: target.id,
        createdAt: now,
      };
      const nextTrip = {
        ...trip,
        expenses: trip.expenses.filter((e) => e.id !== body.expenseId),
        activityLogs: [log, ...(trip.activityLogs ?? [])],
      };
      await persistTripTransaction(context.env.DB, nextTrip, now);
      return jsonResponse({ trip: nextTrip });
    }

    if (body.action === "comment" && body.expenseId && body.commentText?.trim()) {
      const target = trip.expenses.find((e) => e.id === body.expenseId);
      if (!target) return errorResponse("Expense not found.", 404);
      const comment = {
        id: `cmt-${Date.now()}`,
        authorId: actorId,
        authorName,
        text: body.commentText.trim(),
        createdAt: now,
      };
      const nextTrip = {
        ...trip,
        expenses: trip.expenses.map((e) =>
          e.id === body.expenseId
            ? { ...e, comments: [...(e.comments ?? []), comment], updatedAt: now }
            : e
        ),
      };
      await persistTripTransaction(context.env.DB, nextTrip, now);
      return jsonResponse({ trip: nextTrip });
    }

    if (!body.expense) {
      return errorResponse("Missing expense payload.", 400);
    }

    // Deduplicate idempotent retries cleanly
    if (body.expense.idempotencyKey && body.action !== "update") {
      const existingDup = trip.expenses.find(
        (e) => e.idempotencyKey && e.idempotencyKey === body.expense!.idempotencyKey
      );
      if (existingDup) {
        return jsonResponse({ trip, expense: existingDup, duplicate: true }, 200);
      }
    }

    const baseCurrency = trip.baseCurrency ?? "INR";
    const incoming = normalizeExpenseRecord(body.expense, baseCurrency);

    // Authoritative server recalculation & validation
    const payersOrig = (incoming.payers ?? []).map((p) => ({
      memberId: p.memberId,
      paidOriginalMinor: p.paidMinor,
    }));
    const percentByMember: Record<string, number> = {};
    const exactByMember: Record<string, number> = {};
    const sharesByMember: Record<string, number> = {};
    const adjByMember: Record<string, number> = {};

    for (const s of incoming.shares ?? []) {
      if (s.percentBps !== undefined) percentByMember[s.memberId] = s.percentBps / 100;
      if (s.exactMinor !== undefined) exactByMember[s.memberId] = s.exactMinor;
      if (s.weightShares !== undefined) sharesByMember[s.memberId] = s.weightShares / 1000;
      if (s.adjustmentMinor !== undefined) adjByMember[s.memberId] = s.adjustmentMinor;
    }

    const calc = calculateSplitAllocations({
      totalOriginalMinor: incoming.originalAmountMinor ?? incoming.baseAmountMinor ?? 0,
      originalCurrency: incoming.originalCurrency ?? baseCurrency,
      baseCurrency,
      exchangeRate: incoming.exchangeRate ?? 1,
      splitMethod: incoming.splitMethod ?? "equal",
      payers: payersOrig.length > 0 ? payersOrig : [{ memberId: incoming.paidById, paidOriginalMinor: incoming.originalAmountMinor ?? 0 }],
      participantIds: incoming.splitWithIds,
      percentByMember,
      exactOriginalByMember: exactByMember,
      sharesByMember,
      adjustmentOriginalByMember: adjByMember,
      itemizedBill: incoming.itemizedBill,
      personalOwnerId: incoming.isPersonal ? incoming.paidById : undefined,
    });

    if (!calc.valid) {
      return errorResponse(calc.error ?? "Invalid expense split calculation.", 400);
    }

    const existingExp = trip.expenses.find((e) => e.id === incoming.id);
    if (
      body.action === "update" &&
      existingExp &&
      body.expectedVersion !== undefined &&
      (existingExp.version ?? 1) !== body.expectedVersion
    ) {
      return errorResponse("This expense was modified by another trip member. Refresh and try again.", 409);
    }

    const savedExpense: TripExpense = {
      ...incoming,
      baseAmountMinor: calc.totalBaseMinor,
      originalAmountMinor: calc.totalOriginalMinor,
      payers: calc.payers,
      shares: calc.shares,
      splitWithIds: calc.splitWithIds,
      splitType: legacySplitTypeFromMethod(incoming.splitMethod ?? "equal"),
      updatedAt: now,
      version: existingExp ? (existingExp.version ?? 1) + 1 : 1,
    };

    const actionType = existingExp
      ? existingExp.splitMethod !== savedExpense.splitMethod
        ? "split_method_changed"
        : "expense_edited"
      : savedExpense.isReimbursement
        ? "reimbursement_requested"
        : "expense_added";

    const log: ExpenseActivityEntry = {
      id: `act-${Date.now()}`,
      action: actionType,
      actorId,
      actorName,
      summary: existingExp
        ? `Updated “${savedExpense.title}” (${savedExpense.splitMethod})`
        : `Added “${savedExpense.title}” (${savedExpense.splitMethod})`,
      expenseId: savedExpense.id,
      createdAt: now,
    };

    const notif: TripNotification = {
      id: `notif-${Date.now()}`,
      kind: savedExpense.isReimbursement
        ? "reimbursement_requested"
        : existingExp
          ? "share_changed"
          : "expense_added",
      title: existingExp ? `Updated: ${savedExpense.title}` : `New expense: ${savedExpense.title}`,
      body: `${actorName} logged ${savedExpense.title} on Day ${savedExpense.dayNumber}`,
      recipientIds: savedExpense.isPrivate ? [actorId] : savedExpense.splitWithIds,
      relatedId: savedExpense.id,
      read: false,
      createdAt: now,
    };

    const nextExpenses = existingExp
      ? trip.expenses.map((e) => (e.id === savedExpense.id ? savedExpense : e))
      : [savedExpense, ...trip.expenses];

    const nextTrip = {
      ...trip,
      expenses: nextExpenses,
      activityLogs: [log, ...(trip.activityLogs ?? [])],
      notifications: [notif, ...(trip.notifications ?? [])],
    };

    await persistTripTransaction(context.env.DB, nextTrip, now);
    return jsonResponse({ trip: nextTrip, expense: savedExpense }, existingExp ? 200 : 201);
  } catch (err) {
    return errorResponse(err instanceof Error ? err.message : "Failed to save expense.", 500);
  }
}
