import {
  filterTripForRequester,
  resolveTripRole,
} from "../../../src/lib/expense-engine";
import type {
  ExpenseActivityEntry,
  SettlementRecord,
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
      return errorResponse("Authentication required to view payment proof.", 401);
    }
    const url = new URL(context.request.url);
    const tripId = url.searchParams.get("tripId") ?? "";
    const proofSettlementId = url.searchParams.get("proofSettlementId") ?? "";
    if (!tripId || !proofSettlementId) {
      return errorResponse("Missing tripId or proofSettlementId.", 400);
    }

    const row = await context.env.DB.prepare("SELECT data FROM trips WHERE id = ?")
      .bind(tripId)
      .first<{ data: string }>();
    if (!row) return errorResponse("Trip not found.", 404);
    const trip = parseStoredTrip(row.data);
    if (!trip) return errorResponse("Corrupted trip payload.", 500);

    if (!resolveTripRole(trip, requester)) {
      return errorResponse("Forbidden: non-members cannot view settlement proof.", 403);
    }

    const target = (trip.settlements ?? []).find((s) => s.id === proofSettlementId);
    if (!target || !target.proofDataUrl) {
      return errorResponse("Payment proof not found.", 404);
    }
    return jsonResponse({ proofDataUrl: target.proofDataUrl });
  } catch (err) {
    return errorResponse(err instanceof Error ? err.message : "Failed to load proof.", 500);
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
      return errorResponse("Authentication required to manage settlements.", 401);
    }

    const body = (await context.request.json()) as {
      tripId?: string;
      action?: "record" | "confirm" | "reject" | "cancel" | "reverse";
      settlement?: SettlementRecord;
      settlementId?: string;
      reason?: string;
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
      return errorResponse("Only active trip members can record or update settlements.", 403);
    }

    const actorId = actor.id;
    const actorName = actor.name;
    const now = new Date().toISOString();
    const uid = () => `${Date.now()}-${Math.floor(Math.random() * 10000)}`;

    if (
      (body.action === "confirm" ||
        body.action === "reject" ||
        body.action === "cancel" ||
        body.action === "reverse") &&
      body.settlementId
    ) {
      const target = (trip.settlements ?? []).find((s) => s.id === body.settlementId);
      if (!target) return errorResponse("Settlement not found.", 404);
      const fromName = trip.members.find((m) => m.id === target.fromMemberId)?.name ?? "Member";
      const toName = trip.members.find((m) => m.id === target.toMemberId)?.name ?? "Member";

      // Older clients may still retry an approval action. Recorded payments
      // already affect balances; a confirmation retry is an idempotent read.
      if (body.action === "confirm") {
        return jsonResponse({ trip: filterTripForRequester(trip, requester), settlement: target });
      }
      const canReverse =
        role === "owner" || target.createdById === actorId ||
        target.fromMemberId === actorId || target.toMemberId === actorId;
      if (!canReverse) {
        return errorResponse("Only a payment participant, its recorder, or the group owner can reverse it.", 403);
      }
      if (target.status === "reversed" || target.status === "cancelled" || target.status === "rejected") {
        return jsonResponse({ trip: filterTripForRequester(trip, requester), settlement: target });
      }
      if (target.status !== "confirmed" && target.status !== "pending_confirmation") {
        return errorResponse("Only recorded payments can be reversed.", 400);
      }
      const reversed: SettlementRecord = {
        ...target,
        status: "reversed",
        reversedById: actorId,
        reversedAt: now,
        reversalReason: body.reason?.trim() || "Payment entry corrected",
      };
      const log: ExpenseActivityEntry = {
        id: `act-${uid()}`,
        action: "settlement_reversed",
        actorId,
        actorName,
        summary: `Reversed settlement ${fromName} → ${toName}`,
        settlementId: reversed.id,
        createdAt: now,
      };
      const notif: TripNotification = {
        id: `notif-rev-${uid()}`,
        kind: "settlement_updated",
        title: `Settlement reversed: ${fromName} → ${toName}`,
        body: reversed.reversalReason || "Payment was reversed; balances updated.",
        recipientIds: [target.fromMemberId, target.toMemberId].filter((id) => id !== actorId),
        relatedId: reversed.id,
        read: false,
        readByIds: [],
        createdAt: now,
      };
      const nextTrip = {
        ...trip,
        settlements: (trip.settlements ?? []).map((s) =>
          s.id === reversed.id ? reversed : s
        ),
        activityLogs: [log, ...(trip.activityLogs ?? [])],
        notifications: [notif, ...(trip.notifications ?? [])],
      };
      await persistTripTransaction(context.env.DB, nextTrip, now, row.data);
      return jsonResponse({
        trip: filterTripForRequester(nextTrip, requester),
        settlement: reversed,
      });
    }

    const incoming = body.settlement;
    if (
      !incoming ||
      incoming.amountMinor <= 0 ||
      incoming.baseAmountMinor <= 0 ||
      incoming.exchangeRate <= 0 ||
      !Number.isFinite(incoming.exchangeRate) ||
      incoming.fromMemberId === incoming.toMemberId
    ) {
      return errorResponse("Invalid settlement payload.", 400);
    }

    if (!trip.members.some((m) => m.id === incoming.fromMemberId) ||
        !trip.members.some((m) => m.id === incoming.toMemberId)) {
      return errorResponse("Sender and recipient must belong to this group.", 400);
    }

    const duplicate = (trip.settlements ?? []).find(
      (s) => s.idempotencyKey === incoming.idempotencyKey || s.id === incoming.id
    );
    if (duplicate) {
      return jsonResponse(
        {
          trip: filterTripForRequester(trip, requester),
          settlement: duplicate,
          duplicate: true,
        },
        200
      );
    }

    // A member records an already completed payment; it immediately changes the ledger.
    const enforcedSettlement: SettlementRecord = {
      ...incoming,
      createdById: actorId,
      status: "confirmed",
      confirmedById: actorId,
      confirmedAt: now,
    };

    const fromName = trip.members.find((m) => m.id === enforcedSettlement.fromMemberId)?.name ?? "Member";
    const toName = trip.members.find((m) => m.id === enforcedSettlement.toMemberId)?.name ?? "Member";
    const log: ExpenseActivityEntry = {
      id: `act-${uid()}`,
      action: "settlement_recorded",
      actorId,
      actorName,
      summary: `${fromName} paid ${toName}`,
      settlementId: enforcedSettlement.id,
      amountDeltaMinor: enforcedSettlement.baseAmountMinor,
      currency: trip.baseCurrency ?? "INR",
      createdAt: now,
    };

    const notifId = `notif-stl-${enforcedSettlement.idempotencyKey}`;
    const alreadyNotif = (trip.notifications ?? []).some((n) => n.id === notifId);
    const notif: TripNotification | null = alreadyNotif
      ? null
      : {
          id: notifId,
          kind: "settlement_recorded",
          title: `Payment recorded: ${fromName} → ${toName}`,
          body: `${actorName} recorded a ${enforcedSettlement.method.toUpperCase()} payment.`,
          recipientIds: [enforcedSettlement.fromMemberId, enforcedSettlement.toMemberId].filter((id) => id !== actorId),
          relatedId: enforcedSettlement.id,
          read: false,
          readByIds: [],
          createdAt: now,
        };

    const nextTrip = {
      ...trip,
      settlements: [enforcedSettlement, ...(trip.settlements ?? [])],
      activityLogs: [log, ...(trip.activityLogs ?? [])],
      notifications: notif
        ? [notif, ...(trip.notifications ?? [])]
        : trip.notifications ?? [],
    };

    await persistTripTransaction(context.env.DB, nextTrip, now, row.data);
    return jsonResponse(
      {
        trip: filterTripForRequester(nextTrip, requester),
        settlement: enforcedSettlement,
      },
      201
    );
  } catch (err) {
    return errorResponse(err instanceof Error ? err.message : "Failed to save settlement.", 500);
  }
}
