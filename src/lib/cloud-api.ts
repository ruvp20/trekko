import type { Trip } from "@/types/trip";

export interface CloudHealth {
  ok: boolean;
  database: string;
  env: string;
  cloudDb: boolean;
  tripCount: number;
}

const updateQueues = new Map<string, Promise<void>>();

export async function cloudCheckHealth(): Promise<CloudHealth | null> {
  try {
    const res = await fetch("/api/health", { cache: "no-store" });
    if (!res.ok) return null;
    const data = (await res.json()) as CloudHealth;
    return data?.ok ? data : null;
  } catch {
    return null;
  }
}

export async function cloudFetchTripsByIds(ids: string[]): Promise<Trip[] | null> {
  if (ids.length === 0) return [];
  try {
    const res = await fetch(`/api/trips?ids=${encodeURIComponent(ids.join(","))}`, {
      cache: "no-store",
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { trips?: Trip[] };
    return Array.isArray(data.trips) ? data.trips : null;
  } catch {
    return null;
  }
}

export async function cloudCreateTrip(trip: Trip): Promise<Trip | null> {
  try {
    const res = await fetch("/api/trips", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ trip }),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { trip?: Trip };
    return data.trip ?? null;
  } catch {
    return null;
  }
}

export function cloudUpdateTrip(trip: Trip): Promise<void> {
  const prev = updateQueues.get(trip.id) ?? Promise.resolve();
  const next = prev
    .catch(() => {})
    .then(async () => {
      try {
        await fetch(`/api/trips/${encodeURIComponent(trip.id)}`, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ trip }),
        });
      } catch {
        // Offline or unreachable — local storage & OPFS remain intact
      }
    });
  updateQueues.set(trip.id, next);
  return next;
}

export async function cloudDeleteTrip(tripId: string): Promise<boolean> {
  try {
    const res = await fetch(`/api/trips/${encodeURIComponent(tripId)}`, {
      method: "DELETE",
    });
    return res.ok;
  } catch {
    return false;
  }
}

export interface CloudJoinResult {
  status: "joined" | "not_found" | "error" | "unavailable";
  trip?: Trip;
  alreadyMember?: boolean;
}

export async function cloudJoinByCode(
  code: string,
  memberName: string
): Promise<CloudJoinResult> {
  try {
    const res = await fetch("/api/trips/join", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ code, memberName }),
    });
    const contentType = res.headers.get("content-type") ?? "";
    if (res.status === 404) {
      return { status: contentType.includes("application/json") ? "not_found" : "unavailable" };
    }
    if (!res.ok) {
      if (!contentType.includes("application/json")) {
        return { status: "unavailable" };
      }
      return { status: "error" };
    }
    const data = (await res.json()) as { trip?: Trip; alreadyMember?: boolean };
    if (!data.trip) return { status: "error" };
    return {
      status: "joined",
      trip: data.trip,
      alreadyMember: data.alreadyMember,
    };
  } catch {
    return { status: "unavailable" };
  }
}
