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

      if (body.action === "confirm") {
        // Recipient-only confirmation RBAC
        if (target.toMemberId !== actorId) {
          return errorResponse(
            `Forbidden: only the payment recipient (${toName}) can confirm receiving this repayment.`,
            403
          );
        }
        if (target.status === "confirmed") {
          return jsonResponse({
            trip: filterTripForRequester(trip, requester),
            settlement: target,
          });
        }
        if (target.status !== "pending_confirmation") {
          return errorResponse(`Cannot confirm a settlement in status "${target.status}".`, 400);
        }

        const confirmed: SettlementRecord = {
          ...target,
          status: "confirmed",
          confirmedById: actorId,
          confirmedAt: now,
        };
        const log: ExpenseActivityEntry = {
          id: `act-${uid()}`,
          action: "settlement_confirmed",
          actorId,
          actorName,
          summary: `Confirmed ${fromName} → ${toName} payment`,
          settlementId: confirmed.id,
          amountDeltaMinor: confirmed.baseAmountMinor,
          currency: trip.baseCurrency ?? "INR",
          createdAt: now,
        };
        const nextTrip = {
          ...trip,
          settlements: (trip.settlements ?? []).map((s) =>
            s.id === confirmed.id ? confirmed : s
          ),
          activityLogs: [log, ...(trip.activityLogs ?? [])],
        };
        await persistTripTransaction(context.env.DB, nextTrip, now, row.data);
        return jsonResponse({
          trip: filterTripForRequester(nextTrip, requester),
          settlement: confirmed,
        });
      }

      if (body.action === "reject") {
        if (target.toMemberId !== actorId) {
          return errorResponse(
            `Forbidden: only the recipient (${toName}) can reject a pending settlement.`,
            403
          );
        }
        if (target.status !== "pending_confirmation") {
          return errorResponse("Only pending settlements can be rejected.", 400);
        }
        const updated: SettlementRecord = {
          ...target,
          status: "rejected",
          rejectedById: actorId,
          rejectedAt: now,
          rejectionReason: body.reason?.trim() || "Payment not received",
        };
        const log: ExpenseActivityEntry = {
          id: `act-${uid()}`,
          action: "settlement_rejected",
          actorId,
          actorName,
          summary: `${toName} rejected repayment from ${fromName}`,
          settlementId: updated.id,
          createdAt: now,
        };
        const notif: TripNotification = {
          id: `notif-rej-${uid()}`,
          kind: "settlement_updated",
          title: `Repayment rejected by ${toName}`,
          body: updated.rejectionReason || `${toName} marked payment as not received.`,
          recipientIds: [target.fromMemberId],
          relatedId: updated.id,
          read: false,
          readByIds: [],
          createdAt: now,
        };
        const nextTrip = {
          ...trip,
          settlements: (trip.settlements ?? []).map((s) =>
            s.id === updated.id ? updated : s
          ),
          activityLogs: [log, ...(trip.activityLogs ?? [])],
          notifications: [notif, ...(trip.notifications ?? [])],
        };
        await persistTripTransaction(context.env.DB, nextTrip, now, row.data);
        return jsonResponse({
          trip: filterTripForRequester(nextTrip, requester),
          settlement: updated,
        });
      }

      if (body.action === "cancel") {
        if (target.fromMemberId !== actorId && target.createdById !== actorId) {
          return errorResponse("Forbidden: only the sender can cancel a pending repayment.", 403);
        }
        if (target.status !== "pending_confirmation") {
          return errorResponse("Only pending settlements can be cancelled.", 400);
        }
        const updated: SettlementRecord = {
          ...target,
          status: "cancelled",
          cancelledAt: now,
        };
        const log: ExpenseActivityEntry = {
          id: `act-${uid()}`,
          action: "settlement_cancelled",
          actorId,
          actorName,
          summary: `${actorName} cancelled pending payment ${fromName} → ${toName}`,
          settlementId: updated.id,
          createdAt: now,
        };
        const nextTrip = {
          ...trip,
          settlements: (trip.settlements ?? []).map((s) =>
            s.id === updated.id ? updated : s
          ),
          activityLogs: [log, ...(trip.activityLogs ?? [])],
        };
        await persistTripTransaction(context.env.DB, nextTrip, now, row.data);
        return jsonResponse({
          trip: filterTripForRequester(nextTrip, requester),
          settlement: updated,
        });
      }

      // action === "reverse"
      if (target.toMemberId !== actorId && role !== "owner") {
        return errorResponse(
          "Forbidden: only the recipient or trip owner can reverse a confirmed settlement.",
          403
        );
      }
      if (target.status !== "confirmed") {
        return errorResponse("Only confirmed settlements can be reversed.", 400);
      }
      const reversed: SettlementRecord = {
        ...target,
        status: "reversed",
        reversedById: actorId,
        reversedAt: now,
        reversalReason: body.reason?.trim() || "Reversed after verification",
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
        body: reversed.reversalReason || "Confirmed settlement was reversed; balances updated.",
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

    if (incoming.fromMemberId !== actorId && incoming.toMemberId !== actorId) {
      return errorResponse(
        "Forbidden: you can only record repayments where you are the sender or recipient.",
        403
      );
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

    // Server determines initial status: ONLY recipient logging payment directly can mark confirmed immediately!
    const recipientLoggedDirectly = incoming.toMemberId === actorId && incoming.status === "confirmed";
    const enforcedSettlement: SettlementRecord = {
      ...incoming,
      createdById: actorId,
      status: recipientLoggedDirectly ? "confirmed" : "pending_confirmation",
      confirmedById: recipientLoggedDirectly ? actorId : undefined,
      confirmedAt: recipientLoggedDirectly ? now : undefined,
    };

    const fromName = trip.members.find((m) => m.id === enforcedSettlement.fromMemberId)?.name ?? "Member";
    const toName = trip.members.find((m) => m.id === enforcedSettlement.toMemberId)?.name ?? "Member";
    const log: ExpenseActivityEntry = {
      id: `act-${uid()}`,
      action: enforcedSettlement.status === "confirmed" ? "settlement_confirmed" : "settlement_recorded",
      actorId,
      actorName,
      summary:
        enforcedSettlement.status === "confirmed"
          ? `${fromName} → ${toName} payment confirmed`
          : `${fromName} recorded payment to ${toName} (pending confirmation)`,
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
          kind:
            enforcedSettlement.status === "confirmed"
              ? "settlement_recorded"
              : "settlement_confirmation_needed",
          title:
            enforcedSettlement.status === "confirmed"
              ? `Settlement recorded: ${fromName} → ${toName}`
              : `Confirm payment from ${fromName}`,
          body:
            enforcedSettlement.status === "confirmed"
              ? `${fromName} settled with ${toName} via ${enforcedSettlement.method.toUpperCase()}.`
              : `${fromName} marked a ${enforcedSettlement.method.toUpperCase()} repayment pending your confirmation.`,
          recipientIds:
            enforcedSettlement.status === "confirmed"
              ? [enforcedSettlement.fromMemberId]
              : [enforcedSettlement.toMemberId],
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
