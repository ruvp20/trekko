import * as React from "react";
import { AvatarGroup } from "@/components/avatar";
import { Badge } from "@/components/badge";
import { Button } from "@/components/button";
import { CopyButton } from "@/components/copy-button";
import { EmptyState } from "@/components/empty-state";
import { CalendarIcon } from "@/components/icons/calendar";
import { CompassIcon } from "@/components/icons/compass";
import { MapPinIcon } from "@/components/icons/map-pin";
import { PlusIcon } from "@/components/icons/plus";
import { TrashIcon } from "@/components/icons/trash";
import { UsersIcon } from "@/components/icons/users";
import { LiveMap, type MapPing } from "@/components/live-map";
import { Progress } from "@/components/progress";
import { SegmentedControl } from "@/components/segmented-control";
import { DeleteTripDialog, ShareInviteDialog } from "@/components/planner/modals";
import {
  computeGroupLedger,
  formatMoney,
  formatTripDateSpan,
} from "@/lib/trip-math";
import { useTrips } from "@/context/trip-context";
import { cn } from "@/lib/utils";
import type { Trip, TripStatus } from "@/types/trip";

export function TripsPage() {
  const {
    trips,
    activeTrip,
    setActiveTripId,
    setActiveTab,
    setTripModalOpen,
    setJoinModalOpen,
    currency,
  } = useTrips();

  const [statusFilter, setStatusFilter] = React.useState<"all" | TripStatus>("all");
  const [shareTrip, setShareTrip] = React.useState<Trip | null>(null);
  const [deleteTarget, setDeleteTarget] = React.useState<Trip | null>(null);

  const filteredTrips = React.useMemo(() => {
    if (statusFilter === "all") return trips;
    return trips.filter((t) => t.status === statusFilter);
  }, [statusFilter, trips]);

  const mapPings: MapPing[] = React.useMemo(() => {
    if (trips.length === 0) return [];
    const ordered = activeTrip
      ? [...trips.filter((t) => t.id !== activeTrip.id), activeTrip]
      : trips;
    return ordered.map((t) => ({
      id: t.id,
      lat: t.destCoords.lat,
      lon: t.destCoords.lon,
      from: t.originCoords,
      label: `${t.name} · ${formatMoney(t.budgetINR, currency)}`,
      detail: `${t.originCity} → ${t.destination}`,
    }));
  }, [activeTrip, currency, trips]);

  const mapMarkers = React.useMemo(
    () =>
      trips.map((t) => ({
        lat: t.destCoords.lat,
        lon: t.destCoords.lon,
        label: t.destination,
      })),
    [trips]
  );

  return (
    <div className="flex flex-col gap-7">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-heading text-[30px] font-bold tracking-[-0.02em]">
            Your trips
          </h1>
          <p className="mt-1 text-[13.5px] text-muted-foreground">
            Create a getaway, share a 6-digit invite code, or join a friend’s trip.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {trips.length > 0 && (
            <SegmentedControl
              label="Filter trips"
              size="sm"
              value={statusFilter}
              onValueChange={(v) => setStatusFilter(v as "all" | TripStatus)}
              options={[
                { value: "all", label: "All" },
                { value: "upcoming", label: "Upcoming" },
                { value: "completed", label: "Completed" },
              ]}
            />
          )}
          <Button
            variant="outline"
            size="md"
            icon={<UsersIcon size={15} />}
            onClick={() => setJoinModalOpen(true)}
          >
            Join by code
          </Button>
          <Button
            variant="primary"
            size="md"
            icon={<PlusIcon size={15} />}
            onClick={() => setTripModalOpen(true)}
          >
            New trip
          </Button>
        </div>
      </div>

      {trips.length === 0 ? (
        <EmptyState
          scene="inbox"
          title="No trips planned yet"
          description="Create your first trip to generate a 6-digit invite code, or join one from a friend."
          action={{
            label: "Create a trip",
            onAction: () => setTripModalOpen(true),
          }}
          secondaryAction={{
            label: "Join with 6-digit code",
            onAction: () => setJoinModalOpen(true),
          }}
          className="!bg-card rounded-[22px] border border-border"
        />
      ) : (
        <section className="grid grid-cols-1 gap-5 lg:grid-cols-12">
          <div className="lg:col-span-5">
            <LiveMap
              pings={mapPings}
              markers={mapMarkers}
              className="h-full min-h-[270px] !bg-card"
            />
          </div>

          <div className="flex flex-col gap-3 lg:col-span-7">
            {filteredTrips.length === 0 ? (
              <EmptyState
                scene="search"
                title="No trips match this filter"
                description="Show all trips or start a new one."
                action={{
                  label: "Show all trips",
                  onAction: () => setStatusFilter("all"),
                }}
                className="!bg-card rounded-[22px] border border-border"
              />
            ) : (
              filteredTrips.map((trip) => {
                const isSelected = trip.id === activeTrip?.id;
                const ledger = computeGroupLedger(trip);
                const pct = Math.min(
                  100,
                  Math.round((ledger.totalSpentINR / Math.max(1, trip.budgetINR)) * 100)
                );
                const tone =
                  trip.status === "upcoming"
                    ? "primary"
                    : trip.status === "planning"
                      ? "warning"
                      : "success";

                return (
                  <div
                    key={trip.id}
                    onClick={() => setActiveTripId(trip.id)}
                    className={cn(
                      "flex flex-col gap-3 rounded-2xl border bg-card p-4 transition-all cursor-pointer",
                      isSelected
                        ? "border-primary ring-2 ring-primary/12"
                        : "border-border hover:border-primary/40"
                    )}
                  >
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <h3 className="font-heading truncate text-[19px] font-bold tracking-[-0.01em] text-foreground">
                            {trip.name}
                          </h3>
                          <Badge
                            tone={tone}
                            size="sm"
                            dot={trip.status === "upcoming" ? "pulse" : false}
                          >
                            {trip.status.toUpperCase()}
                          </Badge>
                        </div>
                        <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px] text-muted-foreground">
                          <span className="inline-flex items-center gap-1">
                            <MapPinIcon size={12} />
                            {trip.destination}
                          </span>
                          <span className="inline-flex items-center gap-1">
                            <CalendarIcon size={12} />
                            {formatTripDateSpan(trip.startDate, trip.endDate)}
                          </span>
                        </div>
                      </div>

                      <div
                        className="flex items-center gap-1.5"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <div className="flex items-center gap-1 rounded-full border border-border bg-secondary/50 pl-2.5 pr-1 py-0.5">
                          <button
                            type="button"
                            onClick={() => setShareTrip(trip)}
                            className="text-[11px] font-semibold text-primary tabular-nums cursor-pointer hover:underline"
                          >
                            Code {trip.joinCode}
                          </button>
                          <CopyButton
                            text={trip.joinCode}
                            label="Copy trip code"
                            size="xs"
                            variant="ghost"
                          />
                        </div>

                        <Button
                          variant="ghost"
                          size="icon"
                          aria-label={`Delete ${trip.name}`}
                          onClick={() => setDeleteTarget(trip)}
                          icon={<TrashIcon size={14} className="text-destructive" />}
                        />
                      </div>
                    </div>

                    <Progress
                      value={pct}
                      label={`${formatMoney(ledger.totalSpentINR, currency)} of ${formatMoney(trip.budgetINR, currency)}`}
                      doneLabel="Budget fully allocated"
                    />

                    <div className="flex items-center justify-between gap-2 pt-0.5">
                      <AvatarGroup
                        people={trip.members.map((m) => ({
                          name: m.name,
                          src: m.avatar,
                        }))}
                        max={5}
                        size="xs"
                      />

                      <div className="flex items-center gap-2">
                        <Button
                          variant="outline"
                          size="xs"
                          icon={<UsersIcon size={12} />}
                          onClick={(e) => {
                            e.stopPropagation();
                            setShareTrip(trip);
                          }}
                        >
                          Invite
                        </Button>
                        <Button
                          variant={isSelected ? "primary" : "secondary"}
                          size="xs"
                          icon={<CompassIcon size={12} />}
                          onClick={(e) => {
                            e.stopPropagation();
                            setActiveTripId(trip.id);
                            setActiveTab("plan");
                          }}
                        >
                          {isSelected ? "Open plan" : "Select"}
                        </Button>
                      </div>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </section>
      )}

      <ShareInviteDialog
        trip={shareTrip}
        open={Boolean(shareTrip)}
        onOpenChange={(open) => {
          if (!open) setShareTrip(null);
        }}
      />

      <DeleteTripDialog
        trip={deleteTarget}
        open={Boolean(deleteTarget)}
        onOpenChange={(open) => {
          if (!open) setDeleteTarget(null);
        }}
      />
    </div>
  );
}
