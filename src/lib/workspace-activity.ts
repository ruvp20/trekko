import type { Trip } from "@/types/trip"

export function getWorkspaceActivity(trips: Trip[]) {
  return trips
    .flatMap((trip) => (trip.activityLogs ?? []).map((log) => ({ trip, log })))
    .sort((a, b) => Date.parse(b.log.createdAt) - Date.parse(a.log.createdAt))
}
