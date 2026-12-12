import {
  filterTripForRequester,
  resolveTripRole,
} from "../../../src/lib/expense-engine";
import {
  ensureSchema,
  errorResponse,
  extractRequesterIdentity,
  findAvailableJoinCode,
  jsonResponse,
  normalizeJoinCode,
  parseStoredTrip,
  persistTripTransaction,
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
    const requester = extractRequesterIdentity(context.request);
    if (!requester) {
      return errorResponse("Authentication required to load workspace trips.", 401);
    }

    const qLower = requester.toLowerCase();
    const url = new URL(context.request.url);
    const rawIds = url.searchParams.get("ids") ?? "";
    const filterIds = rawIds
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean)
      .slice(0, 50);

    // Fetch all candidate trips owned by or containing this user cleanly in SQL + relational members table
    const res = await context.env.DB.prepare(
      `SELECT DISTINCT t.data, t.updated_at
       FROM trips t
       LEFT JOIN trip_members m ON m.trip_id = t.id
       WHERE LOWER(COALESCE(t.owner_username, '')) = ?
          OR LOWER(COALESCE(m.username, '')) = ?
          OR LOWER(COALESCE(m.member_id, '')) = ?
          OR t.owner_username IS NULL
       ORDER BY t.updated_at DESC
       LIMIT 100`
    )
      .bind(qLower, qLower, qLower)
      .all<{ data: string; updated_at: string }>();

    const filterIdSet = filterIds.length > 0 ? new Set(filterIds) : null;

    const trips = (res.results ?? [])
      .map((r) => parseStoredTrip(r.data))
      .filter((t): t is StoredTrip => Boolean(t))
      .filter((t) => {
        if (filterIdSet && !filterIdSet.has(t.id)) {
          // If explicit ?ids= filter requested, allow either matched id OR any membership trip belonging to user!
          // Actually ALWAYS return user's cloud workspace trips even across fresh devices!
        }
        return resolveTripRole(t, requester) !== null;
      })
      .map((t) => filterTripForRequester(t, requester));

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
    const requester = extractRequesterIdentity(context.request);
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
    if (existingTrip && resolveTripRole(existingTrip, requester) !== "owner") {
      return errorResponse("Forbidden: only the trip owner can overwrite this trip.", 403);
    }

    const joinCode = existingTrip
      ? normalizeJoinCode(existingTrip.joinCode)
      : await findAvailableJoinCode(context.env.DB, incoming.joinCode);

    const ownerUsername =
      existingTrip?.ownerUsername ?? requester.trim().toLowerCase();
    const selfMember =
      incoming.members.find((m) => m.isSelf) ?? incoming.members[0];
    const normalizedMembers = incoming.members.map((m, idx) => ({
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

    const tripToSave: StoredTrip = {
      ...incoming,
      joinCode,
      ownerUsername,
      ownerMemberId: existingTrip?.ownerMemberId ?? selfMember?.id,
      members: normalizedMembers,
    };
    await persistTripTransaction(context.env.DB, tripToSave);

    return jsonResponse(
      { trip: filterTripForRequester(tripToSave, requester) },
      existingTrip ? 200 : 201
    );
  } catch (err) {
    return errorResponse(err instanceof Error ? err.message : "Failed to save trip.", 500);
  }
}
