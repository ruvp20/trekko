import { filterTripForRequester } from "../../../src/lib/expense-engine";
import {
  ensureSchema,
  errorResponse,
  initialsOf,
  jsonResponse,
  normalizeJoinCode,
  parseStoredTrip,
  persistTripTransaction,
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
      username?: string;
      avatar?: string;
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
    const cleanUsername = body?.username?.trim().toLowerCase() || undefined;
    const now = new Date().toISOString();

    const existing = trip.members.find(
      (m) =>
        (cleanUsername && m.username?.toLowerCase() === cleanUsername) ||
        m.name.toLowerCase() === cleanMember.toLowerCase()
    );

    let updatedTrip = trip;
    let alreadyMember = false;

    if (existing) {
      if (existing.status === "left") {
        // Reactivate returning member while preserving historical expense IDs & balances
        updatedTrip = {
          ...trip,
          members: trip.members.map((m) =>
            m.id === existing.id
              ? {
                  ...m,
                  status: "active",
                  leftAt: undefined,
                  avatar: body.avatar ?? m.avatar,
                  username: cleanUsername ?? m.username,
                }
              : m
          ),
          activityLogs: [
            {
              id: `act-${Date.now()}`,
              action: "member_joined",
              actorId: existing.id,
              actorName: existing.name,
              summary: `${existing.name} rejoined the trip`,
              createdAt: now,
            },
            ...(trip.activityLogs ?? []),
          ],
        };
        await persistTripTransaction(context.env.DB, updatedTrip, now);
      } else {
        alreadyMember = true;
      }
    } else {
      const nextMember: StoredMember = {
        id: `usr-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
        name: cleanMember,
        initials: initialsOf(cleanMember),
        username: cleanUsername,
        avatar: body.avatar,
        isSelf: trip.members.length === 0,
        status: "active",
        joinedAt: now,
      };
      // IMPORTANT: Do NOT mutate trip.expenses — newly joined members are only available
      // for new expenses, never retroactively added to historical splits.
      updatedTrip = {
        ...trip,
        members: [...trip.members, nextMember],
        activityLogs: [
          {
            id: `act-${Date.now()}`,
            action: "member_joined",
            actorId: nextMember.id,
            actorName: nextMember.name,
            summary: `${nextMember.name} joined via code ${code}`,
            createdAt: now,
          },
          ...(trip.activityLogs ?? []),
        ],
      };

      await persistTripTransaction(context.env.DB, updatedTrip, now);
    }

    const requesterKey = cleanUsername ?? existing?.id ?? cleanMember;
    return jsonResponse({
      trip: filterTripForRequester(updatedTrip, requesterKey),
      alreadyMember,
    });
  } catch (err) {
    return errorResponse(err instanceof Error ? err.message : "Failed to join trip.", 500);
  }
}
