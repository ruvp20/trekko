import {
  ensureSchema,
  errorResponse,
  initialsOf,
  jsonResponse,
  normalizeJoinCode,
  parseStoredTrip,
  type PagesContext,
  type StoredMember,
} from "../_db";

export async function onRequestPost(context: PagesContext): Promise<Response> {
  if (!context.env.DB) {
    return errorResponse("D1 database binding (DB) is not configured.", 500);
  }
  try {
    await ensureSchema(context.env.DB);
    const body = (await context.request.json()) as {
      code?: string;
      memberName?: string;
    };
    const code = normalizeJoinCode(body?.code ?? "");
    if (code.length !== 6) {
      return errorResponse("Enter a valid 6-digit invite code.", 400);
    }

    const row = await context.env.DB.prepare(
      "SELECT data FROM trips WHERE join_code = ?"
    )
      .bind(code)
      .first<{ data: string }>();

    if (!row) {
      return errorResponse(`No trip found with code ${code}.`, 404);
    }

    const trip = parseStoredTrip(row.data);
    if (!trip) {
      return errorResponse("Stored trip data is invalid.", 500);
    }

    const cleanMember = (body?.memberName ?? "").trim() || "Traveler";
    const existing = trip.members.find(
      (m) => m.name.toLowerCase() === cleanMember.toLowerCase()
    );

    let updatedTrip = trip;
    if (!existing) {
      const nextMember: StoredMember = {
        id: `usr-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
        name: cleanMember,
        initials: initialsOf(cleanMember),
        isSelf: trip.members.length === 0,
      };
      updatedTrip = {
        ...trip,
        members: [...trip.members, nextMember],
      };

      await context.env.DB.prepare(
        "UPDATE trips SET data = ?, updated_at = ? WHERE id = ?"
      )
        .bind(JSON.stringify(updatedTrip), new Date().toISOString(), trip.id)
        .run();
    }

    return jsonResponse({
      trip: updatedTrip,
      alreadyMember: Boolean(existing),
    });
  } catch (err) {
    return errorResponse(err instanceof Error ? err.message : "Failed to join trip.", 500);
  }
}
