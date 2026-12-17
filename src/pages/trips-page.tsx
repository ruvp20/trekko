import { PageHeader } from "@/components/page-header";
import * as React from "react";
import { Archive, ArchiveRestore, Ellipsis, ArrowLeft } from "lucide-react";
import { AvatarGroup } from "@/components/avatar";
import { Badge } from "@/components/badge";
import { Button } from "@/components/button";
import { CopyButton } from "@/components/copy-button";
import { EmptyState } from "@/components/empty-state";
import { CalendarIcon } from "@/components/icons/calendar";
import { CameraIcon } from "@/components/icons/camera";
import { CompassIcon } from "@/components/icons/compass";
import { MapPinIcon } from "@/components/icons/map-pin";
import { PlusIcon } from "@/components/icons/plus";
import { TrashIcon } from "@/components/icons/trash";
import { UsersIcon } from "@/components/icons/users";
import { LiveMap, type MapPing } from "@/components/live-map";
import { Progress } from "@/components/progress";
import { LiquidTabs } from "@/components/liquid-tabs";
import { DropdownMenu } from "@/components/dropdown-menu";
import { ShareInviteDialog } from "@/components/planner/modals";
import { toast } from "@/components/toast-stack";
import { compressCoverPhoto } from "@/lib/image-utils";
import {
  computeGroupLedger,
  formatMoney,
  formatTripDateSpan,
  getActiveTripMembers,
} from "@/lib/trip-math";
import { useTrips } from "@/context/trip-context";

import type { Trip, TripStatus } from "@/types/trip";

export function TripsPage() {
  const {
    trips,
    activeTrip,
    setActiveTripId,
    setActiveTab,
    setTripModalOpen,
    setJoinModalOpen,
    updateTripCover,
    toggleTripArchived,
    isOwner,
    setDeleteGroupId,
    currency,
  } = useTrips();

  const [statusFilter, setStatusFilter] = React.useState<"all" | TripStatus>(
    "all"
  );
  const [shareOpen, setShareOpen] = React.useState(false);
  const [shareTrip, setShareTrip] = React.useState<Trip | null>(null);
  const [coverTargetId, setCoverTargetId] = React.useState<string | null>(null);
  const cardCoverInputRef = React.useRef<HTMLInputElement>(null);

  const handleCardCoverChange = async (
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file || !coverTargetId) return;
    try {
      const dataUrl = await compressCoverPhoto(file);
      updateTripCover(coverTargetId, dataUrl);
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : "Could not upload cover photo"
      );
    } finally {
      setCoverTargetId(null);
    }
  };

  const filteredTrips = React.useMemo(() => {
    if (statusFilter === "all") return trips;
    return trips.filter((t) => t.status === statusFilter);
  }, [statusFilter, trips]);

  const mapTrip =
    filteredTrips.find((trip) => trip.id === activeTrip?.id) ??
    filteredTrips[0];
  const mapPings: MapPing[] = React.useMemo(
    () =>
      filteredTrips.flatMap((trip) => {
        if (!trip.destCoords) return [];
        const from =
          trip.originCity.trim().toLowerCase() === "home"
            ? undefined
            : trip.originCoords;
        return [
          {
            id: trip.id,
            lat: trip.destCoords.lat,
            lon: trip.destCoords.lon,
            from,
            label: `${trip.name} · ${formatMoney(trip.budgetINR, currency)}`,
            detail: from
              ? `${trip.originCity} → ${trip.destination}`
              : trip.destination,
          },
        ];
      }),
    [currency, filteredTrips]
  );
  const mapMarkers = mapPings.map(({ lat, lon, id, label }) => ({
    lat,
    lon,
    label,
    active: id === mapTrip?.id,
  }));

  return (
    <div className="trekko-page trip-manager">
      <button
        className="trekko-text-action w-fit"
        onClick={() => setActiveTab("home")}
      >
        <ArrowLeft size={15} /> All groups
      </button>
      <PageHeader
        title="Manage trips"
        condense={false}
        className="trekko-hairline-heading"
        actions={[
          {
            id: "new",
            label: "New trip",
            primary: true,
            icon: <PlusIcon size={15} />,
            onAction: () => setTripModalOpen(true),
          },
        ]}
      />
      {trips.length > 0 && (
        <div className="trip-toolbar">
          <LiquidTabs
            label="Filter trips"
            value={statusFilter}
            onValueChange={(v) => setStatusFilter(v as "all" | TripStatus)}
            tabs={[
              { value: "all", label: "All" },
              { value: "upcoming", label: "Upcoming" },
              ...(trips.some((t) => t.status === "planning") ||
              statusFilter === "planning"
                ? [{ value: "planning", label: "Planning" }]
                : []),
              { value: "completed", label: "Completed" },
            ]}
          />
          <Button
            variant="outline"
            icon={<UsersIcon size={15} />}
            onClick={() => setJoinModalOpen(true)}
          >
            Join by code
          </Button>
        </div>
      )}
      {trips.length === 0 ? (
        <EmptyState
          scene="inbox"
          title="No trips planned yet"
          description="Create your first trip to generate a 6-character invite code, or join one from a friend."
          action={{
            label: "Create a trip",
            onAction: () => setTripModalOpen(true),
          }}
          secondaryAction={{
            label: "Join with 6-character code",
            onAction: () => setJoinModalOpen(true),
          }}
          className="rounded-[22px] border border-border !bg-card"
        />
      ) : (
        <section className="trip-layout">
          <div className="grid min-w-0 gap-4">
            {filteredTrips.length === 0 ? (
              <EmptyState
                scene="search"
                title="No trips match this filter"
                description="Show all trips or start a new one."
                action={{
                  label: "Show all trips",
                  onAction: () => setStatusFilter("all"),
                }}
                className="rounded-[22px] border border-border !bg-card"
              />
            ) : (
              filteredTrips.map((trip, idx) => {
                const isSelected = trip.id === activeTrip?.id;
                const ledger = computeGroupLedger(trip);
                const pct = Math.min(
                  100,
                  Math.round(
                    (ledger.totalSpentINR / Math.max(1, trip.budgetINR)) * 100
                  )
                );
                const members = getActiveTripMembers(trip);
                const owner = isOwner(trip);
                const invite = () => {
                  setShareTrip(trip);
                  setShareOpen(true);
                };
                return (
                  <article
                    key={trip.id}
                    aria-label={trip.name}
                    data-selected={isSelected}
                    className="desk-card trip-entry trekko-stagger cursor-pointer"
                    onClick={(event) => {
                      if (
                        event.target instanceof Element &&
                        event.currentTarget.contains(event.target) &&
                        !event.target.closest("button,a")
                      )
                        setActiveTripId(trip.id);
                    }}
                    style={
                      { "--stagger": Math.min(idx, 5) } as React.CSSProperties
                    }
                  >
                    <div className="flex items-start gap-3">
                      <button
                        type="button"
                        className="trekko-tile-icon relative cursor-pointer"
                        aria-label={`Change cover photo for ${trip.name}`}
                        onClick={() => {
                          setCoverTargetId(trip.id);
                          cardCoverInputRef.current?.click();
                        }}
                      >
                        {trip.heroImage ? (
                          <img src={trip.heroImage} alt="" />
                        ) : (
                          <CameraIcon size={18} />
                        )}
                      </button>
                      <button
                        type="button"
                        aria-label={`Select ${trip.name}`}
                        aria-pressed={isSelected}
                        className="min-w-0 flex-1 cursor-pointer text-left"
                        onClick={() => setActiveTripId(trip.id)}
                      >
                        <span className="block font-heading text-xl leading-tight font-bold wrap-anywhere">
                          {trip.name}
                        </span>
                        <span className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
                          <span className="flex min-w-0 items-center gap-1">
                            <MapPinIcon size={13} />
                            {trip.destination}
                            {!trip.destCoords && " · Locating…"}
                          </span>
                          <span className="flex min-w-0 items-center gap-1">
                            <CalendarIcon size={13} />
                            {formatTripDateSpan(trip.startDate, trip.endDate)}
                          </span>
                        </span>
                      </button>
                      {owner && (
                        <DropdownMenu
                          label="Trip options"
                          align="end"
                          trigger={
                            <Button
                              size="icon"
                              variant="ghost"
                              aria-label={`Options for ${trip.name}`}
                              icon={<Ellipsis size={19} />}
                            />
                          }
                          items={[
                            {
                              id: "archive",
                              label: trip.archived
                                ? "Reopen trip"
                                : "Complete & archive",
                              icon: trip.archived ? (
                                <ArchiveRestore />
                              ) : (
                                <Archive />
                              ),
                              onSelect: () =>
                                toggleTripArchived(trip.id, !trip.archived),
                            },
                            {
                              id: "delete",
                              label: "Delete group",
                              destructive: true,
                              icon: <TrashIcon />,
                              onSelect: () => setDeleteGroupId(trip.id),
                            },
                          ]}
                        />
                      )}
                    </div>
                    <div className="trip-meta">
                      <Badge
                        size="sm"
                        tone={trip.archived ? "neutral" : "primary"}
                      >
                        {trip.archived
                          ? "Archived"
                          : trip.status[0].toUpperCase() + trip.status.slice(1)}
                      </Badge>
                      <span>{owner ? "Owner" : "Member"}</span>
                      <div className="ml-auto flex items-center">
                        <button
                          className="cursor-pointer font-medium text-primary"
                          onClick={invite}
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
                    </div>
                    <div className="grid gap-2">
                      <div className="flex justify-between gap-2 text-xs text-muted-foreground tabular-nums">
                        <span>
                          <b className="text-foreground">
                            {formatMoney(ledger.totalSpentINR, currency)}
                          </b>{" "}
                          of {formatMoney(trip.budgetINR, currency)}
                        </span>
                        <span>{pct}%</span>
                      </div>
                      <Progress value={pct} showValue={false} />
                    </div>
                    <div className="trip-actions">
                      <div className="mr-auto flex items-center gap-2 text-xs text-muted-foreground">
                        <AvatarGroup
                          people={members.map((m) => ({
                            name: m.name,
                            src: m.avatar,
                          }))}
                          max={3}
                          size="xs"
                        />
                        {members.length}{" "}
                        {members.length === 1 ? "member" : "members"}
                      </div>
                      <Button
                        variant="outline"
                        size="sm"
                        icon={<UsersIcon size={14} />}
                        onClick={invite}
                      >
                        Invite
                      </Button>
                      <Button
                        variant={isSelected ? "primary" : "secondary"}
                        size="sm"
                        icon={<CompassIcon size={14} />}
                        onClick={() => {
                          setActiveTripId(trip.id);
                          setActiveTab("plan");
                        }}
                      >
                        Open plan
                      </Button>
                    </div>
                  </article>
                );
              })
            )}
          </div>
          {mapTrip && (
            <aside className="desk-card trip-map">
              <h2>Trip map</h2>
              <LiveMap
                key={statusFilter}
                pings={mapPings}
                markers={mapMarkers}
                showLabel={false}
              />

              <div className="trip-actions">
                <div className="min-w-0 flex-1">
                  <small className="text-muted-foreground">
                    {mapTrip.id === activeTrip?.id
                      ? "Selected trip"
                      : "Showing on map"}
                  </small>
                  <strong className="block truncate text-sm">
                    {mapTrip.name}
                  </strong>
                  <span className="block text-xs text-muted-foreground">
                    {mapPings.find((ping) => ping.id === mapTrip.id)?.detail ??
                      mapTrip.destination}
                  </span>
                </div>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    setActiveTripId(mapTrip.id);
                    setActiveTab("expenses");
                  }}
                >
                  Expenses
                </Button>
              </div>
            </aside>
          )}
        </section>
      )}

      <ShareInviteDialog
        trip={shareTrip}
        open={shareOpen}
        onOpenChange={setShareOpen}
        onAfterClose={() => setShareTrip(null)}
      />

      <input
        ref={cardCoverInputRef}
        type="file"
        accept="image/*"
        onChange={(e) => void handleCardCoverChange(e)}
        className="sr-only"
      />
    </div>
  );
}
