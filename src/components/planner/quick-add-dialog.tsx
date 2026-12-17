import { useRef, useState } from "react";
import {
  CalendarPlus,
  ChevronLeft,
  Plus,
  ReceiptText,
  UserPlus,
} from "lucide-react";
import { Button } from "@/components/button";
import { Dialog } from "@/components/dialog";
import { Select } from "@/components/select";
import { AddStopDialog, ShareInviteDialog } from "@/components/planner/modals";
import { useTrips } from "@/context/trip-context";

const actions = [
  { id: "group", label: "Create new group", shortLabel: "Group", icon: Plus },
  {
    id: "friend",
    label: "Add new friend",
    shortLabel: "Friend",
    icon: UserPlus,
  },
  {
    id: "expense",
    label: "New expense",
    shortLabel: "Expense",
    icon: ReceiptText,
  },
  { id: "stop", label: "New stop", shortLabel: "Stop", icon: CalendarPlus },
] as const;

type Action = (typeof actions)[number]["id"];
type GroupAction = Exclude<Action, "group">;
type Destination =
  { kind: "group" } | { kind: GroupAction; tripId: string; dayNumber?: number };

export function QuickAddDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const {
    trips,
    activeTrip,
    setActiveTripId,
    setActiveTab,
    setTripModalOpen,
    openAddExpense,
  } = useTrips();
  const [mode, setMode] = useState<GroupAction | null>(null);
  const [groupId, setGroupId] = useState("");
  const [day, setDay] = useState("");
  const [inviteId, setInviteId] = useState("");
  const [inviteOpen, setInviteOpen] = useState(false);
  const [stopTarget, setStopTarget] = useState<{
    dayNumber: number;
    tripId: string;
  } | null>(null);
  const [stopOpen, setStopOpen] = useState(false);
  const nextAction = useRef<Destination | null>(null);

  const groups = trips.filter(
    (trip) => !trip.archived && (mode !== "stop" || trip.days.length > 0)
  );
  const group = groups.find((trip) => trip.id === groupId);
  const selectedDay = group?.days.find(
    (option) => String(option.dayNumber) === day
  );
  const actionLabel =
    actions.find((action) => action.id === mode)?.label ?? "Quick add";

  function leaveFor(next: Destination) {
    if (nextAction.current) return;
    nextAction.current = next;
    onOpenChange(false);
  }

  function choose(kind: Action) {
    if (kind === "group") {
      leaveFor({ kind });
      return;
    }
    const defaultGroup = trips.find(
      (trip) =>
        trip.id === activeTrip?.id &&
        !trip.archived &&
        (kind !== "stop" || trip.days.length)
    );
    setGroupId(defaultGroup?.id ?? "");
    setDay(String(defaultGroup?.days[0]?.dayNumber ?? ""));
    setMode(kind);
  }

  function afterClose() {
    const next = nextAction.current;
    nextAction.current = null;
    setMode(null);
    if (!next) return;
    if (next.kind === "group") {
      setTripModalOpen(true);
      return;
    }
    const trip = trips.find(
      (option) => option.id === next.tripId && !option.archived
    );
    if (!trip) return;
    if (next.kind === "friend") {
      setInviteId(trip.id);
      setInviteOpen(true);
      return;
    }
    setActiveTripId(trip.id);
    if (next.kind === "expense") {
      setActiveTab("expenses");
      openAddExpense();
    } else if (
      next.dayNumber !== undefined &&
      trip.days.some((option) => option.dayNumber === next.dayNumber)
    ) {
      setStopTarget({ tripId: trip.id, dayNumber: next.dayNumber });
      setStopOpen(true);
    }
  }

  return (
    <>
      <Dialog
        open={open}
        onOpenChange={onOpenChange}
        onAfterClose={afterClose}
        size="sm"
        title={actionLabel}
        description={mode ? "Choose which group to use." : undefined}
      >
        {mode ? (
          <div className="grid gap-3 py-1">
            {groups.length > 0 ? (
              <>
                <Select
                  label="Group"
                  value={group?.id ?? null}
                  placeholder="Select a group"
                  mobileDrawer={false}
                  options={groups.map((trip) => ({
                    value: trip.id,
                    label: trip.name,
                  }))}
                  onValueChange={(id) => {
                    setGroupId(id);
                    setDay(
                      String(
                        groups.find((trip) => trip.id === id)?.days[0]
                          ?.dayNumber ?? ""
                      )
                    );
                  }}
                />
                {mode === "stop" && group && (
                  <Select
                    label="Day"
                    value={selectedDay ? String(selectedDay.dayNumber) : null}
                    mobileDrawer={false}
                    options={group.days.map((option) => ({
                      value: String(option.dayNumber),
                      label: `Day ${option.dayNumber} · ${option.title}`,
                    }))}
                    onValueChange={setDay}
                  />
                )}
              </>
            ) : (
              <p className="text-muted-foreground">
                Create a group before using this shortcut.
              </p>
            )}
            <div className="flex items-center justify-between gap-2 border-t border-border pt-3">
              <Button
                variant="ghost"
                icon={<ChevronLeft size={16} />}
                onClick={() => setMode(null)}
              >
                Back
              </Button>
              {groups.length === 0 ? (
                <Button onClick={() => leaveFor({ kind: "group" })}>
                  Create group
                </Button>
              ) : (
                <Button
                  disabled={!group || (mode === "stop" && !selectedDay)}
                  onClick={() =>
                    group &&
                    leaveFor({
                      kind: mode,
                      tripId: group.id,
                      dayNumber: selectedDay?.dayNumber,
                    })
                  }
                >
                  Continue
                </Button>
              )}
            </div>
          </div>
        ) : (
          <div className="quick-add-list">
            {actions.map(({ id, label, shortLabel, icon: Icon }) => (
              <button
                key={id}
                type="button"
                className="quick-add-option"
                aria-label={label}
                onClick={() => choose(id)}
              >
                <span className="quick-add-icon">
                  <Icon size={21} aria-hidden="true" />
                </span>
                <span>{shortLabel}</span>
              </button>
            ))}
          </div>
        )}
      </Dialog>
      <ShareInviteDialog
        trip={trips.find((trip) => trip.id === inviteId) ?? null}
        open={inviteOpen}
        onOpenChange={setInviteOpen}
      />
      {stopTarget && (
        <AddStopDialog
          open={stopOpen}
          onOpenChange={setStopOpen}
          onAfterClose={() => setStopTarget(null)}
          dayNumber={stopTarget.dayNumber}
          tripId={stopTarget.tripId}
        />
      )}
    </>
  );
}
