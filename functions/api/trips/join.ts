import { filterTripForRequester } from "../../../src/lib/expense-engine";
import {
  ensureSchema,
  errorResponse,
  extractAuthenticatedRequester,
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
    const requester = await extractAuthenticatedRequester(
      context.request,
      context.env.DB,
      context.env
    );
    if (!requester) {
      return errorResponse("Sign in before joining a cloud trip.", 401);
    }

    const body = (await context.request.json()) as {
      code?: string;
      memberName?: string;
      avatar?: string;
    };
    const code = normalizeJoinCode(body?.code ?? "");
    if (code.length !== 6) {
      return errorResponse("Enter a valid 6-character invite code.", 400);
    }

    const row = await context.env.DB.prepare(
      "SELECT data FROM trips WHERE UPPER(join_code) = ?"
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

    const cleanUsername = requester.trim().toLowerCase();
    const userRow = await context.env.DB.prepare(
      "SELECT display_name FROM users WHERE username = ?"
    )
      .bind(cleanUsername)
      .first<{ display_name: string }>();
    const cleanMember =
      (body?.memberName ?? "").trim() || userRow?.display_name || requester;
    const now = new Date().toISOString();

    // Match strictly by authenticated username or member ID to prevent duplicates or name collisions
    const existing = trip.members.find(
      (m) =>
        m.username?.toLowerCase() === cleanUsername ||
        m.id.toLowerCase() === cleanUsername ||
        (trip.ownerUsername?.toLowerCase() === cleanUsername &&
          (m.id === trip.ownerMemberId || m.role === "owner"))
    );

    let updatedTrip = trip;
    let alreadyMember = false;

    if (existing) {
      if (existing.status === "left") {
        updatedTrip = {
          ...trip,
          members: trip.members.map((m) =>
            m.id === existing.id
              ? {
                  ...m,
                  status: "active",
                  leftAt: undefined,
                  avatar: body.avatar ?? m.avatar,
                  username: cleanUsername,
                }
              : m
          ),
          activityLogs: [
            {
              id: `act-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
              action: "member_joined",
              actorId: existing.id,
              actorName: existing.name,
              summary: `${existing.name} rejoined the trip`,
              createdAt: now,
            },
            ...(trip.activityLogs ?? []),
          ],
        };
        await persistTripTransaction(context.env.DB, updatedTrip, now, row.data);
      } else {
        alreadyMember = true;
      }
    } else {
      const nextMember: StoredMember = {
        id: `usr-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
        name: cleanMember,
        initials: initialsOf(cleanMember),
        username: cleanUsername,
        role: "member",
        avatar: body.avatar,
        isSelf: false,
        status: "active",
        joinedAt: now,
      };
      // Newly joined users are always standard "member" role; never retroactively added to past expenses.
      updatedTrip = {
        ...trip,
        members: [...trip.members, nextMember],
        activityLogs: [
          {
            id: `act-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
            action: "member_joined",
            actorId: nextMember.id,
            actorName: nextMember.name,
            summary: `${nextMember.name} joined via code ${code}`,
            createdAt: now,
          },
          ...(trip.activityLogs ?? []),
        ],
        notifications: [
          {
            id: `notif-join-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
            kind: "expense_added",
            title: `${nextMember.name} joined ${trip.name}`,
            body: `${nextMember.name} is now active in the trip and ready for expense splits.`,
            recipientIds: trip.members.map((m) => m.id),
            read: false,
            readByIds: [],
            createdAt: now,
          },
          ...(trip.notifications ?? []),
        ],
      };

      await persistTripTransaction(context.env.DB, updatedTrip, now, row.data);
    }

    return jsonResponse({
      trip: filterTripForRequester(updatedTrip, cleanUsername),
      alreadyMember,
    });
  } catch (err) {
    return errorResponse(err instanceof Error ? err.message : "Failed to join trip.", 500);
  }
}
