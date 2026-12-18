import {
  filterTripForRequester,
  resolveTripRole,
} from "../../../src/lib/expense-engine";
import {
  ensureSchema,
  errorResponse,
  extractAuthenticatedRequester,
  findMemberForAuth,
  jsonResponse,
  normalizeJoinCode,
  parseStoredTrip,
  persistTripTransaction,
  tripSnapshotGuard,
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
    const requester = await extractAuthenticatedRequester(
      context.request,
      context.env.DB,
      context.env
    );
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
    const requester = await extractAuthenticatedRequester(
      context.request,
      context.env.DB,
      context.env
    );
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
        Boolean(existingTrip.archived) !== Boolean(incoming.archived) ||
        Boolean(existingTrip.simplifyDebts ?? true) !== Boolean(incoming.simplifyDebts ?? true);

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

    if (callerRole !== "owner") {
      const actor = findMemberForAuth(existingTrip, requester);
      mergedMembers = existingTrip.members.map((orig) => {
        const inc = incoming.members.find((m) => m.id === orig.id);
        if (!inc) return orig;
        if (actor && orig.id === actor.id) {
          return { ...orig, status: inc.status ?? orig.status, leftAt: inc.leftAt };
        }
        return orig;
      });
    }

    // Financial records (expenses, settlements, activityLogs, notifications) MUST go
    // through /api/expenses, /api/settlements, and /api/notifications so optimistic
    // locking, RBAC, and server calculations cannot be bypassed via full-trip PUT.
    const tripToSave: StoredTrip = {
      ...existingTrip,
      name: callerRole === "owner" ? incoming.name : existingTrip.name,
      destination: callerRole === "owner" ? incoming.destination : existingTrip.destination,
      country: callerRole === "owner" ? incoming.country : existingTrip.country,
      originCity: callerRole === "owner" ? incoming.originCity : existingTrip.originCity,
      originCoords: incoming.originCoords ?? existingTrip.originCoords,
      destCoords: incoming.destCoords ?? existingTrip.destCoords,
      startDate: callerRole === "owner" ? incoming.startDate : existingTrip.startDate,
      endDate: callerRole === "owner" ? incoming.endDate : existingTrip.endDate,
      status: callerRole === "owner" ? incoming.status : existingTrip.status,
      archived: callerRole === "owner" ? incoming.archived : existingTrip.archived,
      budgetINR: callerRole === "owner" ? incoming.budgetINR : existingTrip.budgetINR,
      simplifyDebts:
        callerRole === "owner"
          ? incoming.simplifyDebts ?? existingTrip.simplifyDebts ?? true
          : existingTrip.simplifyDebts ?? true,
      categoryBudgetsINR:
        callerRole === "owner"
          ? incoming.categoryBudgetsINR ?? existingTrip.categoryBudgetsINR
          : existingTrip.categoryBudgetsINR,
      joinCode: code,
      heroImage: incoming.heroImage !== undefined ? incoming.heroImage : existingTrip.heroImage,
      notes: incoming.notes,
      days: incoming.days,
      packingTasks: incoming.packingTasks,
      customCategories: incoming.customCategories ?? existingTrip.customCategories,
      savedSplitPresets: incoming.savedSplitPresets ?? existingTrip.savedSplitPresets,
      members: mergedMembers,
      expenses: existingTrip.expenses,
      settlements: existingTrip.settlements,
      activityLogs: existingTrip.activityLogs,
      notifications: existingTrip.notifications,
      reminderLastSent: existingTrip.reminderLastSent,
    };

    await persistTripTransaction(context.env.DB, tripToSave, undefined, existingRow!.data);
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
    const requester = await extractAuthenticatedRequester(
      context.request,
      context.env.DB,
      context.env
    );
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
      tripSnapshotGuard(context.env.DB, id, existingRow.data),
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
      context.env.DB.prepare("DELETE FROM expense_comments WHERE trip_id = ?").bind(id),
      context.env.DB.prepare("DELETE FROM expense_disputes WHERE trip_id = ?").bind(id),
      context.env.DB.prepare("DELETE FROM expense_versions WHERE trip_id = ?").bind(id),
      context.env.DB.prepare("DELETE FROM expenses WHERE trip_id = ?").bind(id),
      context.env.DB.prepare("DELETE FROM settlements WHERE trip_id = ?").bind(id),
      context.env.DB.prepare("DELETE FROM expense_categories WHERE trip_id = ?").bind(id),
      context.env.DB.prepare("DELETE FROM category_budgets WHERE trip_id = ?").bind(id),
      context.env.DB.prepare("DELETE FROM saved_split_presets WHERE trip_id = ?").bind(id),
      context.env.DB.prepare("DELETE FROM trip_members WHERE trip_id = ?").bind(id),
      context.env.DB.prepare("DELETE FROM expense_audit_logs WHERE trip_id = ?").bind(id),
      context.env.DB.prepare("DELETE FROM notification_reads WHERE trip_id = ?").bind(id),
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
