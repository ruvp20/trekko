import {
  filterTripForRequester,
  formatMinorMoney,
  resolveTripRole,
} from "../../src/lib/expense-engine";
import type { TripNotification } from "../../src/types/trip";
import {
  ensureSchema,
  errorResponse,
  extractAuthenticatedRequester,
  findMemberForAuth,
  jsonResponse,
  parseStoredTrip,
  persistTripTransaction,
  type PagesContext,
} from "./_db";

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
      return errorResponse("Authentication required.", 401);
    }

    const body = (await context.request.json()) as {
      tripId?: string;
      action?: "mark_read" | "send_reminder";
      notificationIds?: string[];
      fromMemberId?: string;
      toMemberId?: string;
      amountMinor?: number;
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
      return errorResponse("Forbidden: active trip membership required.", 403);
    }

    const now = new Date().toISOString();
    const actorId = actor.id;

    if (body.action === "mark_read") {
      if (body.notificationIds !== undefined && (!Array.isArray(body.notificationIds) || body.notificationIds.some(id => typeof id !== "string"))) {
        return errorResponse("Invalid notification IDs.", 400);
      }
      const selected = body.notificationIds ? new Set(body.notificationIds) : null;
      const nextTrip = {
        ...trip,
        notifications: (trip.notifications ?? []).map((n) => {
          if ((selected && !selected.has(n.id)) || (n.recipientIds?.length && !n.recipientIds.includes(actorId))) return n;
          const readers = new Set(n.readByIds ?? []);
          readers.add(actorId);
          return {
            ...n,
            readByIds: Array.from(readers),
          };
        }),
      };
      await persistTripTransaction(context.env.DB, nextTrip, now, row.data);
      return jsonResponse({ trip: filterTripForRequester(nextTrip, requester) });
    }

    if (body.action === "send_reminder" && body.fromMemberId && body.toMemberId && body.amountMinor) {
      if (body.toMemberId !== actorId && role !== "owner") {
        return errorResponse("Forbidden: only the creditor or owner can send reminders.", 403);
      }
      const key = `${body.fromMemberId}->${body.toMemberId}`;
      const last = trip.reminderLastSent?.[key];
      const nowMs = Date.now();
      if (last && nowMs - new Date(last).getTime() < 12 * 60 * 60 * 1000) {
        return errorResponse("Reminder already sent recently (12-hour limit per member).", 429);
      }
      const fromName = trip.members.find((m) => m.id === body.fromMemberId)?.name ?? "Member";
      const toName = trip.members.find((m) => m.id === body.toMemberId)?.name ?? "Member";
      const baseCurrency = trip.baseCurrency ?? "INR";
      const notif: TripNotification = {
        id: `notif-rem-${nowMs}-${Math.floor(Math.random() * 1000)}`,
        kind: "payment_reminder",
        title: "Friendly payment reminder",
        body: `Reminder sent to ${fromName} for ${formatMinorMoney(body.amountMinor, baseCurrency)} owed to ${toName}.`,
        recipientIds: [body.fromMemberId],
        reminderKey: key,
        read: false,
        readByIds: [],
        createdAt: now,
      };
      const nextTrip = {
        ...trip,
        reminderLastSent: { ...(trip.reminderLastSent ?? {}), [key]: now },
        notifications: [notif, ...(trip.notifications ?? [])],
      };
      await persistTripTransaction(context.env.DB, nextTrip, now, row.data);
      return jsonResponse({ trip: filterTripForRequester(nextTrip, requester) });
    }

    return errorResponse("Invalid notification action.", 400);
  } catch (err) {
    return errorResponse(err instanceof Error ? err.message : "Notification action failed.", 500);
  }
}
