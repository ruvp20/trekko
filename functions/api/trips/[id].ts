import {
  filterTripForRequester,
  resolveTripRole,
} from "../../../src/lib/expense-engine";
import {
  ensureSchema,
  errorResponse,
  extractRequesterIdentity,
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
    if (!requester) {
      return errorResponse("Authentication required to view trip details.", 401);
    }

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

    if (resolveTripRole(trip, requester) === null) {
      return errorResponse("Access denied: you are not a member of this trip.", 403);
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
    if (!requester) {
      return errorResponse("Authentication required to update a trip.", 401);
    }
    const body = (await context.request.json()) as { trip?: StoredTrip };
    const incoming = body?.trip;
    const tripId = context.params.id;

    if (!incoming || incoming.id !== tripId) {
      return errorResponse("Trip ID mismatch.", 400);
    }

    const code = normalizeJoinCode(incoming.joinCode || "");
    if (code.length !== 6) {
      return errorResponse("Trip join code must be 6 characters.", 400);
    }

    const validationErr = validateTripExpensesOnServer(incoming);
    if (validationErr) {
      return errorResponse(validationErr, 400);
    }

    const existingRow = await context.env.DB.prepare("SELECT data FROM trips WHERE id = ?")
      .bind(tripId)
      .first<{ data: string }>();
    const existingTrip = existingRow ? parseStoredTrip(existingRow.data) : null;

    if (!existingTrip) {
      return errorResponse("Trip not found.", 404);
    }

    const callerRole = resolveTripRole(existingTrip, requester);
    if (!callerRole) {
      return errorResponse("Forbidden: only active trip members can update this trip.", 403);
    }

    if (callerRole !== "owner") {
      const codeChanged = normalizeJoinCode(existingTrip.joinCode) !== code;
      const metaChanged =
        existingTrip.name !== incoming.name ||
        existingTrip.destination !== incoming.destination ||
        existingTrip.budgetINR !== incoming.budgetINR ||
        Boolean(existingTrip.archived) !== Boolean(incoming.archived);

      if (codeChanged || metaChanged) {
        return errorResponse(
          "Forbidden: only the trip owner can edit trip settings, invite codes, or archive status.",
          403
        );
      }
    }

    const codeConflict = await context.env.DB.prepare(
      "SELECT id FROM trips WHERE UPPER(join_code) = ? AND id != ?"
    )
      .bind(code, tripId)
      .first<{ id: string }>();
    if (codeConflict) {
      return errorResponse("Invite code is already in use by another trip.", 409);
    }

    let mergedMembers = incoming.members;
    const incomingMemberIds = new Set(incoming.members.map((m) => m.id));
    const newRemoteMembers = existingTrip.members.filter(
      (m) => !incomingMemberIds.has(m.id)
    );
    if (newRemoteMembers.length > 0) {
      mergedMembers = [...incoming.members, ...newRemoteMembers];
    }

    // Never allow a non-owner member to alter owner roles or mark other members as left
    if (callerRole !== "owner") {
      const qLower = requester.toLowerCase();
      mergedMembers = existingTrip.members.map((orig) => {
        const inc = incoming.members.find((m) => m.id === orig.id);
        if (!inc) return orig;
        const isRequesterSelf =
          orig.username?.toLowerCase() === qLower ||
          orig.id.toLowerCase() === qLower ||
          orig.name.toLowerCase() === qLower;
        if (isRequesterSelf) {
          return { ...orig, status: inc.status ?? orig.status, leftAt: inc.leftAt };
        }
        return orig;
      });
    }

    let mergedExpenses = incoming.expenses;
    const incomingExpIds = new Set(incoming.expenses.map((e) => e.id));
    const hiddenPrivateOthers = existingTrip.expenses.filter(
      (e) => e.isPrivate && !incomingExpIds.has(e.id)
    );
    if (hiddenPrivateOthers.length > 0) {
      mergedExpenses = [...incoming.expenses, ...hiddenPrivateOthers];
    }

    const tripToSave: StoredTrip = {
      ...incoming,
      joinCode: code,
      ownerUsername: existingTrip.ownerUsername,
      ownerMemberId: existingTrip.ownerMemberId,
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
    if (!requester) {
      return errorResponse("Authentication required to delete a trip.", 401);
    }

    const existingRow = await context.env.DB.prepare("SELECT data FROM trips WHERE id = ?")
      .bind(context.params.id)
      .first<{ data: string }>();
    if (!existingRow) {
      return errorResponse("Trip not found.", 404);
    }
    const existingTrip = parseStoredTrip(existingRow.data);
    if (!existingTrip) {
      return errorResponse("Corrupted trip payload.", 500);
    }

    const role = resolveTripRole(existingTrip, requester);
    if (role !== "owner") {
      return errorResponse("Forbidden: only the trip owner can delete this trip.", 403);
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
