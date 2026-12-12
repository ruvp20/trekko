import { filterTripForRequester } from "../../../src/lib/expense-engine";
import {
  ensureSchema,
  errorResponse,
  extractRequesterIdentity,
  isAuthorizedTripMember,
  jsonResponse,
  normalizeJoinCode,
  parseStoredTrip,
  persistTripTransaction,
  validateTripExpensesOnServer,
  type PagesContext,
  type StoredTrip,
} from "../_db";

export async function onRequestGet(
  context: PagesContext<{ id: string }>
): Promise<Response> {
  if (!context.env.DB) {
    return errorResponse("D1 database binding (DB) is not configured.", 500);
  }
  try {
    await ensureSchema(context.env.DB);
    const requester = extractRequesterIdentity(context.request);
    const row = await context.env.DB.prepare("SELECT data FROM trips WHERE id = ?")
      .bind(context.params.id)
      .first<{ data: string }>();

    if (!row) {
      return errorResponse("Trip not found.", 404);
    }
    const trip = parseStoredTrip(row.data);
    if (!trip) {
      return errorResponse("Stored trip data is corrupted.", 500);
    }
    return jsonResponse({ trip: filterTripForRequester(trip, requester) });
  } catch (err) {
    return errorResponse(err instanceof Error ? err.message : "Failed to fetch trip.", 500);
  }
}

export async function onRequestPut(
  context: PagesContext<{ id: string }>
): Promise<Response> {
  if (!context.env.DB) {
    return errorResponse("D1 database binding (DB) is not configured.", 500);
  }
  try {
    await ensureSchema(context.env.DB);
    const requester = extractRequesterIdentity(context.request);
    const body = (await context.request.json()) as { trip?: StoredTrip };
    const incoming = body?.trip;
    const tripId = context.params.id;

    if (!incoming || incoming.id !== tripId) {
      return errorResponse("Trip ID mismatch.", 400);
    }

    const code = normalizeJoinCode(incoming.joinCode || "");
    if (code.length !== 6) {
      return errorResponse("Trip join code must be 6 digits.", 400);
    }

    const validationErr = validateTripExpensesOnServer(incoming);
    if (validationErr) {
      return errorResponse(validationErr, 400);
    }

    const existingRow = await context.env.DB.prepare("SELECT data FROM trips WHERE id = ?")
      .bind(tripId)
      .first<{ data: string }>();
    const existingTrip = existingRow ? parseStoredTrip(existingRow.data) : null;

    if (existingTrip && !isAuthorizedTripMember(existingTrip, requester)) {
      return errorResponse("Forbidden: only active trip members can update this trip.", 403);
    }

    const codeConflict = await context.env.DB.prepare(
      "SELECT id FROM trips WHERE join_code = ? AND id != ?"
    )
      .bind(code, tripId)
      .first<{ id: string }>();
    if (codeConflict) {
      return errorResponse("Invite code is already in use by another trip.", 409);
    }

    // Preserve members who joined remotely via 6-digit code + preserve other users' private expenses
    let mergedMembers = incoming.members;
    let mergedExpenses = incoming.expenses;
    if (existingTrip) {
      const incomingMemberIds = new Set(incoming.members.map((m) => m.id));
      const newRemoteMembers = existingTrip.members.filter(
        (m) => !incomingMemberIds.has(m.id)
      );
      if (newRemoteMembers.length > 0) {
        mergedMembers = [...incoming.members, ...newRemoteMembers];
      }

      const incomingExpIds = new Set(incoming.expenses.map((e) => e.id));
      const hiddenPrivateOthers = existingTrip.expenses.filter(
        (e) => e.isPrivate && !incomingExpIds.has(e.id)
      );
      if (hiddenPrivateOthers.length > 0) {
        mergedExpenses = [...incoming.expenses, ...hiddenPrivateOthers];
      }
    }

    const tripToSave: StoredTrip = {
      ...incoming,
      joinCode: code,
      members: mergedMembers,
      expenses: mergedExpenses,
    };

    await persistTripTransaction(context.env.DB, tripToSave);
    return jsonResponse({ trip: filterTripForRequester(tripToSave, requester) });
  } catch (err) {
    return errorResponse(err instanceof Error ? err.message : "Failed to update trip.", 500);
  }
}

export async function onRequestDelete(
  context: PagesContext<{ id: string }>
): Promise<Response> {
  if (!context.env.DB) {
    return errorResponse("D1 database binding (DB) is not configured.", 500);
  }
  try {
    await ensureSchema(context.env.DB);
    const requester = extractRequesterIdentity(context.request);
    const existingRow = await context.env.DB.prepare("SELECT data FROM trips WHERE id = ?")
      .bind(context.params.id)
      .first<{ data: string }>();
    const existingTrip = existingRow ? parseStoredTrip(existingRow.data) : null;
    if (existingTrip && !isAuthorizedTripMember(existingTrip, requester)) {
      return errorResponse("Forbidden: only active trip members can delete this trip.", 403);
    }

    const id = context.params.id;
    const stmts = [
      context.env.DB
        .prepare(
          "DELETE FROM expense_item_allocations WHERE item_id IN (SELECT id FROM expense_items WHERE expense_id IN (SELECT id FROM expenses WHERE trip_id = ?))"
        )
        .bind(id),
      context.env.DB
        .prepare(
          "DELETE FROM expense_items WHERE expense_id IN (SELECT id FROM expenses WHERE trip_id = ?)"
        )
        .bind(id),
      context.env.DB
        .prepare(
          "DELETE FROM expense_payers WHERE expense_id IN (SELECT id FROM expenses WHERE trip_id = ?)"
        )
        .bind(id),
      context.env.DB
        .prepare(
          "DELETE FROM expense_shares WHERE expense_id IN (SELECT id FROM expenses WHERE trip_id = ?)"
        )
        .bind(id),
      context.env.DB.prepare("DELETE FROM expenses WHERE trip_id = ?").bind(id),
      context.env.DB.prepare("DELETE FROM settlements WHERE trip_id = ?").bind(id),
      context.env.DB.prepare("DELETE FROM expense_categories WHERE trip_id = ?").bind(id),
      context.env.DB.prepare("DELETE FROM trip_members WHERE trip_id = ?").bind(id),
      context.env.DB.prepare("DELETE FROM expense_audit_logs WHERE trip_id = ?").bind(id),
      context.env.DB.prepare("DELETE FROM trip_notifications WHERE trip_id = ?").bind(id),
      context.env.DB.prepare("DELETE FROM trips WHERE id = ?").bind(id),
    ];

    if (typeof context.env.DB.batch === "function") {
      await context.env.DB.batch(stmts);
    } else {
      for (const s of stmts) await s.run();
    }

    return jsonResponse({ ok: true, id });
  } catch (err) {
    return errorResponse(err instanceof Error ? err.message : "Failed to delete trip.", 500);
  }
}
