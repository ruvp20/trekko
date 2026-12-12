import {
  ensureSchema,
  errorResponse,
  findAvailableJoinCode,
  jsonResponse,
  parseStoredTrip,
  type PagesContext,
  type StoredTrip,
} from "../_db";

export async function onRequestGet(context: PagesContext): Promise<Response> {
  if (!context.env.DB) {
    return errorResponse("D1 database binding (DB) is not configured.", 500);
  }
  try {
    await ensureSchema(context.env.DB);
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
      .filter((t): t is StoredTrip => Boolean(t));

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

    const existing = await context.env.DB.prepare("SELECT id FROM trips WHERE id = ?")
      .bind(incoming.id)
      .first<{ id: string }>();

    const joinCode = existing
      ? incoming.joinCode
      : await findAvailableJoinCode(context.env.DB, incoming.joinCode);

    const tripToSave: StoredTrip = {
      ...incoming,
      joinCode,
    };
    const serialized = JSON.stringify(tripToSave);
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
        serialized,
        now
      )
      .run();

    return jsonResponse({ trip: tripToSave }, existing ? 200 : 201);
  } catch (err) {
    return errorResponse(err instanceof Error ? err.message : "Failed to save trip.", 500);
  }
}
