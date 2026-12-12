import { filterTripForRequester } from "../../../src/lib/expense-engine";
import {
  ensureSchema,
  errorResponse,
  extractRequesterIdentity,
  findAvailableJoinCode,
  isAuthorizedTripMember,
  jsonResponse,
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
    const url = new URL(context.request.url);
    const rawIds = url.searchParams.get("ids") ?? "";
    const ids = rawIds
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean)
      .slice(0, 50);

    if (ids.length === 0) {
      return jsonResponse({ trips: [] });
    }

    const placeholders = ids.map(() => "?").join(",");
    const res = await context.env.DB.prepare(
      `SELECT data FROM trips WHERE id IN (${placeholders}) ORDER BY updated_at DESC`
    )
      .bind(...ids)
      .all<{ data: string }>();

    const trips = (res.results ?? [])
      .map((r) => parseStoredTrip(r.data))
      .filter((t): t is StoredTrip => Boolean(t))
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
    if (existingTrip && !isAuthorizedTripMember(existingTrip, requester)) {
      return errorResponse("Forbidden: only active trip members can update this trip.", 403);
    }

    const joinCode = existingTrip
      ? incoming.joinCode
      : await findAvailableJoinCode(context.env.DB, incoming.joinCode);

    const tripToSave: StoredTrip = {
      ...incoming,
      joinCode,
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
