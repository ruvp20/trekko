import {
  ensureSchema,
  errorResponse,
  jsonResponse,
  normalizeJoinCode,
  parseStoredTrip,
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
    return jsonResponse({ trip });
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

    const codeConflict = await context.env.DB.prepare(
      "SELECT id FROM trips WHERE join_code = ? AND id != ?"
    )
      .bind(code, tripId)
      .first<{ id: string }>();
    if (codeConflict) {
      return errorResponse("Invite code is already in use by another trip.", 409);
    }

    const tripToSave: StoredTrip = { ...incoming, joinCode: code };
    const now = new Date().toISOString();

    await context.env.DB.prepare(
      `INSERT INTO trips (id, join_code, name, destination, data, updated_at)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         join_code = excluded.join_code,
         name = excluded.name,
         destination = excluded.destination,
         data = excluded.data,
         updated_at = excluded.updated_at`
    )
      .bind(
        tripToSave.id,
        tripToSave.joinCode,
        tripToSave.name,
        tripToSave.destination,
        JSON.stringify(tripToSave),
        now
      )
      .run();

    return jsonResponse({ trip: tripToSave });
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
    await context.env.DB.prepare("DELETE FROM trips WHERE id = ?")
      .bind(context.params.id)
      .run();
    return jsonResponse({ ok: true, id: context.params.id });
  } catch (err) {
    return errorResponse(err instanceof Error ? err.message : "Failed to delete trip.", 500);
  }
}
