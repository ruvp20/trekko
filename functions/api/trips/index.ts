import {
  filterTripForRequester,
  resolveTripRole,
} from "../../../src/lib/expense-engine";
import {
  ensureSchema,
  errorResponse,
  extractAuthenticatedRequester,
  findAvailableJoinCode,
  jsonResponse,
  parseStoredTrip,
  persistTripTransaction,
  stripHeavyMediaForPoll,
  validateTripExpensesOnServer,
  type PagesContext,
  type StoredTrip,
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
      return errorResponse("Authentication required to load workspace trips.", 401);
    }

    const qLower = requester.toLowerCase();
    const res = await context.env.DB.prepare(
      `SELECT DISTINCT t.data, t.updated_at
       FROM trips t
       LEFT JOIN trip_members m ON m.trip_id = t.id
       WHERE LOWER(COALESCE(t.owner_username, '')) = ?
          OR LOWER(COALESCE(m.username, '')) = ?
          OR LOWER(COALESCE(m.member_id, '')) = ?
       ORDER BY t.updated_at DESC`
    )
      .bind(qLower, qLower, qLower)
      .all<{ data: string; updated_at: string }>();

    const trips = (res.results ?? [])
      .map((r) => parseStoredTrip(r.data))
      .filter((t): t is StoredTrip => Boolean(t))
      .filter((t) => resolveTripRole(t, requester) !== null)
      .map((t) => stripHeavyMediaForPoll(filterTripForRequester(t, requester)));

    return jsonResponse({ trips });
  } catch (err) {
    return errorResponse(err instanceof Error ? err.message : "Failed to load trips.", 500);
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
      return errorResponse("Authentication required to create a trip.", 401);
    }
    const body = (await context.request.json()) as { trip?: StoredTrip };
    const incoming = body?.trip;

    if (
      !incoming ||
      typeof incoming.id !== "string" ||
      typeof incoming.name !== "string" ||
      typeof incoming.destination !== "string" ||
      !Array.isArray(incoming.days)
    ) {
      return errorResponse("Invalid trip payload.", 400);
    }

    const validationErr = validateTripExpensesOnServer(incoming);
    if (validationErr) {
      return errorResponse(validationErr, 400);
    }

    const existingRow = await context.env.DB.prepare("SELECT data FROM trips WHERE id = ?")
      .bind(incoming.id)
      .first<{ data: string }>();

    const existingTrip = existingRow ? parseStoredTrip(existingRow.data) : null;
    if (existingTrip) {
      if (resolveTripRole(existingTrip, requester) !== "owner") {
        return errorResponse("Forbidden: this trip belongs to another account.", 403);
      }
      // A queued create can be retried after its response is lost. Preserve
      // edits made on any device since the original trip was created.
      return jsonResponse({ trip: filterTripForRequester(existingTrip, requester) });
    }

    const reqLower = requester.trim().toLowerCase();
    const incomingOwnerLower = incoming.ownerUsername?.trim().toLowerCase();
    if (
      incomingOwnerLower &&
      incomingOwnerLower !== "local" &&
      !incomingOwnerLower.startsWith("local-") &&
      incomingOwnerLower !== reqLower
    ) {
      return errorResponse("Forbidden: trip belongs to another account.", 403);
    }

    const joinCode = await findAvailableJoinCode(context.env.DB, incoming.joinCode);

    const ownerUsername = reqLower;
    const selfMember =
      incoming.members.find((m) => m.isSelf) ?? incoming.members[0];
    const mappedMembers = incoming.members.map((m, idx) => ({
      ...m,
      username:
        m.username?.toLowerCase() ??
        (m.id === selfMember?.id ? ownerUsername : undefined),
      role:
        m.id === selfMember?.id ||
        m.username?.toLowerCase() === ownerUsername ||
        (idx === 0 && !incoming.ownerMemberId)
          ? ("owner" as const)
          : (m.role ?? ("member" as const)),
    }));
    const seenMemberKeys = new Set<string>();
    const normalizedMembers = mappedMembers.filter((m) => {
      const key = m.username?.toLowerCase() || m.id;
      if (seenMemberKeys.has(key)) return false;
      seenMemberKeys.add(key);
      return true;
    });

    const tripToSave: StoredTrip = {
      ...incoming,
      joinCode,
      ownerUsername,
      ownerMemberId: selfMember?.id,
      members: normalizedMembers,
      simplifyDebts: incoming.simplifyDebts ?? true,
    };
    await persistTripTransaction(context.env.DB, tripToSave, undefined, null);

    return jsonResponse(
      { trip: filterTripForRequester(tripToSave, requester) },
      201
    );
  } catch (err) {
    return errorResponse(err instanceof Error ? err.message : "Failed to save trip.", 500);
  }
}
