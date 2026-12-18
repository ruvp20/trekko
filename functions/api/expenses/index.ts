import {
  allocateProportionalMinor,
  calculateSplitAllocations,
  filterTripForRequester,
  legacySplitTypeFromMethod,
  normalizeExpenseRecord,
  resolveTripRole,
} from "../../../src/lib/expense-engine";
import type {
  ExpenseActivityEntry,
  ExpenseDispute,
  ExpenseVersionEntry,
  TripExpense,
  TripNotification,
} from "../../../src/types/trip";
import {
  ensureSchema,
  errorResponse,
  extractAuthenticatedRequester,
  findMemberForAuth,
  jsonResponse,
  parseStoredTrip,
  persistTripTransaction,
  type PagesContext,
} from "../_db";

export async function onRequestGet(context: PagesContext): Promise<Response> {
  if (!context.env.DB) {
    return errorResponse("D1 database binding (DB) is not configured.", 500);
  }
  try {
    await ensureSchema(context.env.DB);
    const requester = await extractAuthenticatedRequester(
      context.request,
      context.env.DB,
      context.env
    );
    if (!requester) {
      return errorResponse("Authentication required to access receipts.", 401);
    }

    const url = new URL(context.request.url);
    const tripId = url.searchParams.get("tripId") ?? "";
    const receiptExpenseId = url.searchParams.get("receiptExpenseId") ?? "";
    if (!tripId || !receiptExpenseId) {
      return errorResponse("Missing tripId or receiptExpenseId.", 400);
    }

    const row = await context.env.DB.prepare("SELECT data FROM trips WHERE id = ?")
      .bind(tripId)
      .first<{ data: string }>();
    if (!row) return errorResponse("Trip not found.", 404);
    const trip = parseStoredTrip(row.data);
    if (!trip) return errorResponse("Corrupted trip payload.", 500);

    const role = resolveTripRole(trip, requester);
    if (!role) return errorResponse("Forbidden: non-members cannot view receipts.", 403);
    const actor = findMemberForAuth(trip, requester);

    const target = trip.expenses.find((e) => e.id === receiptExpenseId);
    if (!target || !target.receipt) return errorResponse("Receipt not found.", 404);
    if (
      target.isPrivate &&
      target.createdById !== actor?.id &&
      target.createdById?.toLowerCase() !== requester &&
      target.paidById !== actor?.id
    ) {
      return errorResponse("Forbidden: private receipt belongs to another member.", 403);
    }

    return jsonResponse({ receipt: target.receipt });
  } catch (err) {
    return errorResponse(err instanceof Error ? err.message : "Failed to load receipt.", 500);
  }
}

export async function onRequestPost(context: PagesContext): Promise<Response> {
  if (!context.env.DB) {
    return errorResponse("D1 database binding (DB) is not configured.", 500);
  }
  try {
    await ensureSchema(context.env.DB);
    const requester = await extractAuthenticatedRequester(
      context.request,
      context.env.DB,
      context.env
    );
    if (!requester) {
      return errorResponse("Authentication required to manage expenses.", 401);
    }

    const body = (await context.request.json()) as {
      tripId?: string;
      action?:
        | "create"
        | "update"
        | "delete"
        | "comment"
        | "edit_comment"
        | "delete_comment"
        | "open_dispute"
        | "resolve_dispute";
      expense?: TripExpense;
      expenseId?: string;
      expectedVersion?: number;
      commentId?: string;
      commentText?: string;
      disputeId?: string;
      disputeReason?: string;
      resolutionNote?: string;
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

    const role = resolveTripRole(trip, requester);
    const actor = findMemberForAuth(trip, requester);
    if (!role || !actor) {
      return errorResponse("Only active trip members can update expenses.", 403);
    }

    const actorId = actor.id;
    const actorName = actor.name;
    const now = new Date().toISOString();
    const uid = () => `${Date.now()}-${Math.floor(Math.random() * 10000)}`;

    const canAccessPrivate = (exp: TripExpense) =>
      !exp.isPrivate ||
      exp.createdById === actorId ||
      exp.createdById?.toLowerCase() === requester ||
      exp.paidById === actorId;

    if (body.action === "delete") {
      const target = trip.expenses.find((e) => e.id === body.expenseId);
      if (!target) return errorResponse("Expense not found.", 404);
      if (!canAccessPrivate(target)) {
        return errorResponse("Forbidden: private expense belongs to another member.", 403);
      }
      if (role !== "owner" && target.createdById && target.createdById !== actorId && target.paidById !== actorId) {
        return errorResponse("Forbidden: only the expense creator or trip owner can delete this expense.", 403);
      }
      const log: ExpenseActivityEntry = {
        id: `act-${uid()}`,
        action: "expense_deleted",
        actorId,
        actorName,
        summary: `Deleted “${target.title}”`,
        expenseId: target.id,
        amountDeltaMinor: -(target.baseAmountMinor ?? 0),
        currency: trip.baseCurrency ?? "INR",
        createdAt: now,
      };
      const nextTrip = {
        ...trip,
        expenses: trip.expenses.filter((e) => e.id !== body.expenseId),
        activityLogs: [log, ...(trip.activityLogs ?? [])],
      };
      await persistTripTransaction(context.env.DB, nextTrip, now, row.data);
      return jsonResponse({ trip: filterTripForRequester(nextTrip, requester) });
    }

    if (body.action === "comment" && body.expenseId && body.commentText?.trim()) {
      const target = trip.expenses.find((e) => e.id === body.expenseId);
      if (!target) return errorResponse("Expense not found.", 404);
      if (!canAccessPrivate(target)) {
        return errorResponse("Forbidden: cannot comment on a private expense.", 403);
      }
      const comment = {
        id: `cmt-${uid()}`,
        authorId: actorId,
        authorName: actorName,
        text: body.commentText.trim(),
        createdAt: now,
      };
      const log: ExpenseActivityEntry = {
        id: `act-${uid()}`,
        action: "expense_commented",
        actorId,
        actorName,
        summary: `Commented on “${target.title}”`,
        expenseId: target.id,
        createdAt: now,
      };
      const nextTrip = {
        ...trip,
        expenses: trip.expenses.map((e) =>
          e.id === body.expenseId
            ? { ...e, comments: [...(e.comments ?? []), comment], updatedAt: now }
            : e
        ),
        activityLogs: [log, ...(trip.activityLogs ?? [])],
      };
      await persistTripTransaction(context.env.DB, nextTrip, now, row.data);
      return jsonResponse({ trip: filterTripForRequester(nextTrip, requester) });
    }

    if (body.action === "edit_comment" && body.expenseId && body.commentId && body.commentText?.trim()) {
      const target = trip.expenses.find((e) => e.id === body.expenseId);
      if (!target || !canAccessPrivate(target)) return errorResponse("Expense not found.", 404);
      const comment = (target.comments ?? []).find((c) => c.id === body.commentId);
      if (!comment) return errorResponse("Comment not found.", 404);
      if (comment.authorId !== actorId && role !== "owner") {
        return errorResponse("Forbidden: you can only edit your own comments.", 403);
      }
      const nextTrip = {
        ...trip,
        expenses: trip.expenses.map((e) =>
          e.id === body.expenseId
            ? {
                ...e,
                comments: (e.comments ?? []).map((c) =>
                  c.id === body.commentId ? { ...c, text: body.commentText!.trim(), editedAt: now } : c
                ),
                updatedAt: now,
              }
            : e
        ),
      };
      await persistTripTransaction(context.env.DB, nextTrip, now, row.data);
      return jsonResponse({ trip: filterTripForRequester(nextTrip, requester) });
    }

    if (body.action === "delete_comment" && body.expenseId && body.commentId) {
      const target = trip.expenses.find((e) => e.id === body.expenseId);
      if (!target || !canAccessPrivate(target)) return errorResponse("Expense not found.", 404);
      const comment = (target.comments ?? []).find((c) => c.id === body.commentId);
      if (!comment) return errorResponse("Comment not found.", 404);
      if (comment.authorId !== actorId && role !== "owner") {
        return errorResponse("Forbidden: you can only delete your own comments.", 403);
      }
      const nextTrip = {
        ...trip,
        expenses: trip.expenses.map((e) =>
          e.id === body.expenseId
            ? {
                ...e,
                comments: (e.comments ?? []).filter((c) => c.id !== body.commentId),
                updatedAt: now,
              }
            : e
        ),
      };
      await persistTripTransaction(context.env.DB, nextTrip, now, row.data);
      return jsonResponse({ trip: filterTripForRequester(nextTrip, requester) });
    }

    if (body.action === "open_dispute" && body.expenseId && body.disputeReason?.trim()) {
      const target = trip.expenses.find((e) => e.id === body.expenseId);
      if (!target || !canAccessPrivate(target)) return errorResponse("Expense not found.", 404);
      const dispute: ExpenseDispute = {
        id: `dsp-${uid()}`,
        raisedById: actorId,
        raisedByName: actorName,
        reason: body.disputeReason.trim(),
        status: "open",
        createdAt: now,
      };
      const log: ExpenseActivityEntry = {
        id: `act-${uid()}`,
        action: "expense_dispute_opened",
        actorId,
        actorName,
        summary: `Flagged split on “${target.title}”: ${dispute.reason}`,
        expenseId: target.id,
        createdAt: now,
      };
      const notif: TripNotification = {
        id: `notif-dsp-${uid()}`,
        kind: "dispute_opened",
        title: `Split flagged: ${target.title}`,
        body: `${actorName}: ${dispute.reason}`,
        recipientIds: target.splitWithIds.filter((id) => id !== actorId),
        relatedId: target.id,
        read: false,
        readByIds: [],
        createdAt: now,
      };
      const nextTrip = {
        ...trip,
        expenses: trip.expenses.map((e) =>
          e.id === body.expenseId
            ? { ...e, disputes: [...(e.disputes ?? []), dispute], updatedAt: now }
            : e
        ),
        activityLogs: [log, ...(trip.activityLogs ?? [])],
        notifications: [notif, ...(trip.notifications ?? [])],
      };
      await persistTripTransaction(context.env.DB, nextTrip, now, row.data);
      return jsonResponse({ trip: filterTripForRequester(nextTrip, requester) });
    }

    if (body.action === "resolve_dispute" && body.expenseId && body.disputeId) {
      const target = trip.expenses.find((e) => e.id === body.expenseId);
      if (!target || !canAccessPrivate(target)) return errorResponse("Expense not found.", 404);
      const log: ExpenseActivityEntry = {
        id: `act-${uid()}`,
        action: "expense_dispute_resolved",
        actorId,
        actorName,
        summary: `Resolved split dispute on “${target.title}”`,
        expenseId: target.id,
        createdAt: now,
      };
      const nextTrip = {
        ...trip,
        expenses: trip.expenses.map((e) =>
          e.id === body.expenseId
            ? {
                ...e,
                disputes: (e.disputes ?? []).map((d) =>
                  d.id === body.disputeId
                    ? {
                        ...d,
                        status: "resolved" as const,
                        resolvedById: actorId,
                        resolvedByName: actorName,
                        resolvedAt: now,
                        resolutionNote: body.resolutionNote?.trim() || undefined,
                      }
                    : d
                ),
                updatedAt: now,
              }
            : e
        ),
        activityLogs: [log, ...(trip.activityLogs ?? [])],
      };
      await persistTripTransaction(context.env.DB, nextTrip, now, row.data);
      return jsonResponse({ trip: filterTripForRequester(nextTrip, requester) });
    }

    if (!body.expense) {
      return errorResponse("Missing expense payload.", 400);
    }

    // Deduplicate idempotent retries cleanly without spawning duplicate expenses/notifications
    if (body.expense.idempotencyKey && body.action !== "update") {
      const existingDup = trip.expenses.find(
        (e) => e.idempotencyKey && e.idempotencyKey === body.expense!.idempotencyKey
      );
      if (existingDup) {
        return jsonResponse(
          {
            trip: filterTripForRequester(trip, requester),
            expense: existingDup,
            duplicate: true,
          },
          200
        );
      }
    }

    const existingExp = trip.expenses.find((e) => e.id === body.expense!.id);
    if (body.action === "update") {
      if (!existingExp) {
        return errorResponse("Expense not found for update.", 404);
      }
      if (!canAccessPrivate(existingExp)) {
        return errorResponse("Forbidden: private expense belongs to another member.", 403);
      }
      if (
        body.expectedVersion !== undefined &&
        (existingExp.version ?? 1) !== body.expectedVersion
      ) {
        return errorResponse(
          "This expense was modified by another trip member. Refresh and try again.",
          409
        );
      }
    }

    const baseCurrency = trip.baseCurrency ?? "INR";
    const incoming = normalizeExpenseRecord(body.expense, baseCurrency);

    if (incoming.isRefund && incoming.refundOfExpenseId) {
      const origExp = trip.expenses.find((e) => e.id === incoming.refundOfExpenseId);
      if (!origExp) {
        return errorResponse("Original expense referenced by refund was not found.", 404);
      }
      if ((incoming.baseAmountMinor ?? 0) > (origExp.baseAmountMinor ?? 0)) {
        return errorResponse("Refund amount cannot exceed the original expense total.", 400);
      }
    }

    // Preserve server receipt dataUrl if client edited expense metadata without re-uploading attachment
    const preservedReceipt =
      incoming.receipt && !incoming.receipt.dataUrl && existingExp?.receipt?.dataUrl
        ? { ...incoming.receipt, dataUrl: existingExp.receipt.dataUrl, hasDataUrl: true }
        : incoming.receipt;

    // Authoritative server recalculation & validation (convert base payers back to original currency when needed)
    const origTotalMinor = incoming.originalAmountMinor ?? incoming.baseAmountMinor ?? 0;
    const origCurrency = incoming.originalCurrency ?? baseCurrency;
    const incomingPayers = incoming.payers ?? [];
    const hasExplicitOrigPayers =
      incomingPayers.length > 0 &&
      incomingPayers.every((p) => typeof p.paidOriginalMinor === "number");
    const scaledOrigPayerMap =
      !hasExplicitOrigPayers && origCurrency !== baseCurrency && incomingPayers.length > 0
        ? allocateProportionalMinor(
            origTotalMinor,
            incomingPayers.map((p) => ({ id: p.memberId, weight: Math.max(0, p.paidMinor) }))
          )
        : null;
    const payersOrig = incomingPayers.map((p) => ({
      memberId: p.memberId,
      paidOriginalMinor:
        p.paidOriginalMinor !== undefined
          ? p.paidOriginalMinor
          : scaledOrigPayerMap
            ? scaledOrigPayerMap[p.memberId] ?? 0
            : p.paidMinor,
    }));
    const percentByMember: Record<string, number> = {};
    const exactByMember: Record<string, number> = {};
    const reimbExactByMember: Record<string, number> = {};
    const sharesByMember: Record<string, number> = {};
    const adjByMember: Record<string, number> = {};

    for (const s of incoming.shares ?? []) {
      if (s.percentBps !== undefined) percentByMember[s.memberId] = s.percentBps / 100;
      if (s.exactMinor !== undefined) {
        exactByMember[s.memberId] = s.exactMinor;
        reimbExactByMember[s.memberId] = s.exactMinor;
      }
      if (s.weightShares !== undefined) sharesByMember[s.memberId] = s.weightShares / 1000;
      if (s.adjustmentMinor !== undefined) adjByMember[s.memberId] = s.adjustmentMinor;
    }

    const calc = calculateSplitAllocations({
      totalOriginalMinor: incoming.originalAmountMinor ?? incoming.baseAmountMinor ?? 0,
      originalCurrency: incoming.originalCurrency ?? baseCurrency,
      baseCurrency,
      exchangeRate: incoming.exchangeRate ?? 1,
      splitMethod: incoming.splitMethod ?? "equal",
      payers:
        payersOrig.length > 0
          ? payersOrig
          : [{ memberId: incoming.paidById, paidOriginalMinor: incoming.originalAmountMinor ?? 0 }],
      participantIds: incoming.splitWithIds,
      percentByMember,
      exactOriginalByMember: exactByMember,
      reimbursementExactOriginalByMember:
        incoming.splitMethod === "reimbursement" && Object.keys(reimbExactByMember).length > 0
          ? reimbExactByMember
          : undefined,
      sharesByMember,
      adjustmentOriginalByMember: adjByMember,
      itemizedBill: incoming.itemizedBill,
      personalOwnerId: incoming.isPersonal ? (incoming.isPrivate ? actorId : incoming.paidById) : undefined,
    });

    if (!calc.valid) {
      return errorResponse(calc.error ?? "Invalid expense split calculation.", 400);
    }

    const versionEntry: ExpenseVersionEntry[] = existingExp
      ? [
          {
            version: existingExp.version ?? 1,
            editedById: actorId,
            editedByName: actorName,
            editedAt: now,
            summary: `Updated from ${(existingExp.baseAmountMinor ?? 0) / 100} (${existingExp.splitMethod ?? "equal"})`,
            previousAmountMinor: existingExp.baseAmountMinor,
            previousSplitMethod: existingExp.splitMethod,
          },
          ...(existingExp.versionHistory ?? []),
        ]
      : [];

    const savedExpense: TripExpense = {
      ...incoming,
      receipt: preservedReceipt,
      baseAmountMinor: calc.totalBaseMinor,
      originalAmountMinor: calc.totalOriginalMinor,
      payers: calc.payers,
      shares: calc.shares,
      splitWithIds: calc.splitWithIds,
      splitType: legacySplitTypeFromMethod(incoming.splitMethod ?? "equal"),
      createdById: existingExp?.createdById ?? actorId,
      createdAt: existingExp?.createdAt ?? now,
      updatedAt: now,
      version: existingExp ? (existingExp.version ?? 1) + 1 : 1,
      versionHistory: versionEntry,
    };

    const actionType = existingExp
      ? existingExp.splitMethod !== savedExpense.splitMethod
        ? "split_method_changed"
        : "expense_edited"
      : savedExpense.isRefund
        ? "expense_refunded"
        : savedExpense.isReimbursement
          ? "reimbursement_requested"
          : "expense_added";

    const log: ExpenseActivityEntry = {
      id: `act-${uid()}`,
      action: actionType,
      actorId,
      actorName,
      summary: existingExp
        ? `Updated “${savedExpense.title}” (${savedExpense.splitMethod})`
        : savedExpense.isRefund
          ? `Recorded refund “${savedExpense.title}”`
          : `Added “${savedExpense.title}” (${savedExpense.splitMethod})`,
      expenseId: savedExpense.id,
      amountDeltaMinor: savedExpense.baseAmountMinor,
      currency: baseCurrency,
      createdAt: now,
    };

    const notifKey = savedExpense.idempotencyKey
      ? `exp-notif-${savedExpense.idempotencyKey}-v${savedExpense.version}`
      : `notif-${uid()}`;
    const alreadyNotified = (trip.notifications ?? []).some((n) => n.id === notifKey);
    const notif: TripNotification | null = alreadyNotified
      ? null
      : {
          id: notifKey,
          kind: savedExpense.isReimbursement
            ? "reimbursement_requested"
            : existingExp
              ? "share_changed"
              : "expense_added",
          title: existingExp ? `Updated: ${savedExpense.title}` : `New expense: ${savedExpense.title}`,
          body: `${actorName} logged ${savedExpense.title} on Day ${savedExpense.dayNumber}`,
          recipientIds: savedExpense.isPrivate
            ? [actorId]
            : savedExpense.splitWithIds.filter((id) => id !== actorId),
          relatedId: savedExpense.id,
          read: false,
          readByIds: [],
          createdAt: now,
        };

    const nextExpenses = existingExp
      ? trip.expenses.map((e) => (e.id === savedExpense.id ? savedExpense : e))
      : [savedExpense, ...trip.expenses];

    const nextTrip = {
      ...trip,
      expenses: nextExpenses,
      activityLogs: [log, ...(trip.activityLogs ?? [])],
      notifications: notif
        ? [notif, ...(trip.notifications ?? [])]
        : trip.notifications ?? [],
    };

    await persistTripTransaction(context.env.DB, nextTrip, now, row.data);
    return jsonResponse(
      { trip: filterTripForRequester(nextTrip, requester), expense: savedExpense },
      existingExp ? 200 : 201
    );
  } catch (err) {
    return errorResponse(err instanceof Error ? err.message : "Failed to save expense.", 500);
  }
}
