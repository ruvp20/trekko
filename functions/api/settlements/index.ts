import type {
  ExpenseActivityEntry,
  SettlementRecord,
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
      action?: "record" | "confirm";
      settlement?: SettlementRecord;
      settlementId?: string;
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
      return errorResponse("Only active trip members can record or confirm settlements.", 403);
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

    if (body.action === "confirm" && body.settlementId) {
      const target = (trip.settlements ?? []).find((s) => s.id === body.settlementId);
      if (!target) return errorResponse("Settlement not found.", 404);
      if (target.status === "confirmed") {
        return jsonResponse({ trip, settlement: target });
      }
      const confirmed: SettlementRecord = {
        ...target,
        status: "confirmed",
        confirmedById: actorId,
        confirmedAt: now,
      };
      const fromName = trip.members.find((m) => m.id === target.fromMemberId)?.name ?? "Member";
      const toName = trip.members.find((m) => m.id === target.toMemberId)?.name ?? "Member";
      const log: ExpenseActivityEntry = {
        id: `act-${Date.now()}`,
        action: "settlement_confirmed",
        actorId,
        actorName,
        summary: `Confirmed ${fromName} -> ${toName} payment`,
        settlementId: confirmed.id,
        createdAt: now,
      };

      const nextTrip = {
        ...trip,
        settlements: (trip.settlements ?? []).map((s) =>
          s.id === confirmed.id ? confirmed : s
        ),
        activityLogs: [log, ...(trip.activityLogs ?? [])],
      };
      await persistTripTransaction(context.env.DB, nextTrip, now);
      return jsonResponse({ trip: nextTrip, settlement: confirmed });
    }

    const incoming = body.settlement;
    if (!incoming || incoming.baseAmountMinor <= 0 || incoming.fromMemberId === incoming.toMemberId) {
      return errorResponse("Invalid settlement payload.", 400);
    }

    const duplicate = (trip.settlements ?? []).find(
      (s) => s.idempotencyKey === incoming.idempotencyKey || s.id === incoming.id
    );
    if (duplicate) {
      return jsonResponse({ trip, settlement: duplicate, duplicate: true }, 200);
    }

    const fromName = trip.members.find((m) => m.id === incoming.fromMemberId)?.name ?? "Member";
    const toName = trip.members.find((m) => m.id === incoming.toMemberId)?.name ?? "Member";
    const log: ExpenseActivityEntry = {
      id: `act-${Date.now()}`,
      action: "settlement_recorded",
      actorId,
      actorName,
      summary: `${fromName} recorded payment to ${toName}`,
      settlementId: incoming.id,
      createdAt: now,
    };

    const notif: TripNotification = {
      id: `notif-${Date.now()}`,
      kind:
        incoming.status === "confirmed"
          ? "settlement_recorded"
          : "settlement_confirmation_needed",
      title:
        incoming.status === "confirmed"
          ? `Settlement recorded: ${fromName} -> ${toName}`
          : `Confirm payment from ${fromName}`,
      body:
        incoming.status === "confirmed"
          ? `${fromName} settled with ${toName} via ${incoming.method.toUpperCase()}.`
          : `${fromName} marked a ${incoming.method.toUpperCase()} repayment pending your confirmation.`,
      recipientIds: [incoming.toMemberId],
      relatedId: incoming.id,
      read: false,
      createdAt: now,
    };

    const nextTrip = {
      ...trip,
      settlements: [incoming, ...(trip.settlements ?? [])],
      activityLogs: [log, ...(trip.activityLogs ?? [])],
      notifications: [notif, ...(trip.notifications ?? [])],
    };

    await persistTripTransaction(context.env.DB, nextTrip, now);
    return jsonResponse({ trip: nextTrip, settlement: incoming }, 201);
  } catch (err) {
    return errorResponse(err instanceof Error ? err.message : "Failed to save settlement.", 500);
  }
}
