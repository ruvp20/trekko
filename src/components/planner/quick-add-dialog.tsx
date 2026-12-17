import { useLayoutEffect, useRef, useState, type RefObject } from "react";
import {
  CalendarPlus,
  ChevronLeft,
  Plus,
  ReceiptText,
  UserPlus,
} from "lucide-react";
import { Button } from "@/components/button";
import { Dialog } from "@/components/dialog";
import { MODAL_ROOT, SCRIM } from "@/components/modal";
import { useInteractionReducedMotion } from "@/components/ui-interaction-motion";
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

function QuickAddFan({
  open,
  onClose,
  onAfterClose,
  onChoose,
  opener,
}: {
  open: boolean;
  onClose: () => void;
  onAfterClose: () => void;
  onChoose: (action: Action) => void;
  opener: RefObject<HTMLButtonElement | null>;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  const afterClose = useRef(onAfterClose);
  const reduced = useInteractionReducedMotion();
  useLayoutEffect(() => {
    afterClose.current = onAfterClose;
  }, [onAfterClose]);

  useLayoutEffect(() => {
    const panel = dialog.current;
    if (!panel) return;
    if (open) {
      if (!panel.open) panel.showModal();
      // Commit the dock position before fanning out, including on the first open.
      panel.getBoundingClientRect();
      panel.dataset.expanded = "true";
      closeButton.current?.focus({ preventScroll: true });
      return;
    }
    if (!panel.open) return;
    panel.dataset.expanded = "false";
    const timer = window.setTimeout(
      () => {
        panel.close();
        opener.current?.focus({ preventScroll: true });
        afterClose.current();
      },
      reduced ? 0 : 300
    );
    return () => window.clearTimeout(timer);
  }, [open, opener, reduced]);

  return (
    <dialog
      ref={dialog}
      className={`${MODAL_ROOT} quick-add-fan`}
      aria-label="Quick add"
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
    >
      <div
        className={`${SCRIM} quick-add-backdrop`}
        aria-hidden="true"
        onClick={onClose}
      />
      <div className="quick-add-cluster" inert={!open}>
        {actions.map(({ id, label, shortLabel, icon: Icon }) => (
          <button
            key={id}
            type="button"
            className="quick-add-orbit"
            data-action={id}
            aria-label={label}
            onClick={() => onChoose(id)}
          >
            <span className="quick-add-circle">
              <Icon size={21} aria-hidden="true" />
            </span>
            <span className="quick-add-caption">{shortLabel}</span>
          </button>
        ))}
        <button
          ref={closeButton}
          type="button"
          className="quick-add-center"
          aria-label="Close quick add"
          onClick={onClose}
        >
          <Plus size={26} aria-hidden="true" />
        </button>
      </div>
    </dialog>
  );
}

export function QuickAddDialog({
  open,
  onOpenChange,
  opener,
}: {
  open: boolean;
  opener: RefObject<HTMLButtonElement | null>;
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
  const [pickerOpen, setPickerOpen] = useState(false);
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
  const fanChoice = useRef<Action | null>(null);
  const returnToFan = useRef(false);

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
    setPickerOpen(false);
  }

  function closeFan() {
    fanChoice.current = null;
    onOpenChange(false);
  }

  function choose(kind: Action) {
    fanChoice.current = kind;
    onOpenChange(false);
  }

  function afterFanClose() {
    const kind = fanChoice.current;
    fanChoice.current = null;
    if (!kind) return;
    if (kind === "group") {
      setTripModalOpen(true);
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
    setPickerOpen(true);
  }

  function afterClose() {
    const next = nextAction.current;
    nextAction.current = null;
    setMode(null);
    if (returnToFan.current) {
      returnToFan.current = false;
      onOpenChange(true);
      return;
    }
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
      <QuickAddFan
        open={open}
        onClose={closeFan}
        onAfterClose={afterFanClose}
        onChoose={choose}
        opener={opener}
      />
      <Dialog
        open={pickerOpen}
        onOpenChange={setPickerOpen}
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
                onClick={() => {
                  returnToFan.current = true;
                  setPickerOpen(false);
                }}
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
        ) : null}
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
