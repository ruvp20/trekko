import { PageHeader } from "@/components/page-header";
import * as React from "react";
import { Badge } from "@/components/badge";
import { Button } from "@/components/button";
import { Checkbox } from "@/components/checkbox";
import { EmptyState } from "@/components/empty-state";
import { ClockIcon } from "@/components/icons/clock";
import { CompassIcon } from "@/components/icons/compass";
import { MapPinIcon } from "@/components/icons/map-pin";
import { PlusIcon } from "@/components/icons/plus";
import { WalletIcon } from "@/components/icons/wallet";
import { InlineEdit } from "@/components/inline-edit";
import { LiquidTabs } from "@/components/liquid-tabs";
import { SegmentedControl } from "@/components/segmented-control";
import { SortableList } from "@/components/sortable-list";
import { StageTimeline, type TimelinePoint, type TimelineStage } from "@/components/stage-timeline";
import { TaskCard, type TaskList } from "@/components/task-card";
import { CategoryIconBadge, StopKindBadge } from "@/components/planner/category-icon";
import { AddStopDialog } from "@/components/planner/modals";
import { computeFinancialLedger, normalizeExpenseRecord } from "@/lib/expense-engine";
import { convertINR, formatMoney, formatTripMoneyMinor } from "@/lib/trip-math";
import { useTrips } from "@/context/trip-context";
import { cn } from "@/lib/utils";
import type { PackingTask } from "@/types/trip";

const TIMELINE_STAGES: TimelineStage[] = [
  { id: "explore", label: "Explore", color: "var(--primary)" },
  { id: "food", label: "Dining", color: "var(--text-secondary)" },
  { id: "transit", label: "Transit", color: "var(--input)" },
  { id: "stay", label: "Stay", color: "var(--text-muted)" },
];

export function PlanPage() {
  const {
    activeTrip,
    currency,
    setTripModalOpen,
    setJoinModalOpen,
    renameTrip,
    updateTripNotes,
    toggleStopDone,
    reorderStops,
    togglePackingTask,
    addPackingTask,
    openAddExpense,
    setActiveTab,
    setEditingExpense,
    setExpenseModalOpen,
  } = useTrips();

  const [selectedDayNum, setSelectedDayNum] = React.useState<number>(() => {
    if (typeof window !== "undefined") {
      try {
        const jump = Number(window.sessionStorage.getItem("trekko-plan-day"));
        if (Number.isFinite(jump) && jump > 0) {
          window.sessionStorage.removeItem("trekko-plan-day");
          return jump;
        }
      } catch {
        // Ignore storage errors
      }
    }
    return activeTrip?.days[0]?.dayNumber ?? 1;
  });
  const [viewMode, setViewMode] = React.useState<"timeline" | "reorder">("timeline");
  const [stopDialogOpen, setStopDialogOpen] = React.useState(false);
  const [dayDir, setDayDir] = React.useState<"fwd" | "back">("fwd");
  const [prevDayNum, setPrevDayNum] = React.useState(selectedDayNum);
  if (selectedDayNum !== prevDayNum) {
    setDayDir(selectedDayNum >= prevDayNum ? "fwd" : "back");
    setPrevDayNum(selectedDayNum);
  }

  const currentDay = activeTrip
    ? activeTrip.days.find((d) => d.dayNumber === selectedDayNum) ?? activeTrip.days[0]
    : undefined;
  const ledger = React.useMemo(
    () => (activeTrip ? computeFinancialLedger(activeTrip) : null),
    [activeTrip]
  );

  if (!activeTrip || !ledger) {
    return (
      <div className="flex flex-col gap-6">
        <PageHeader
          title="Itinerary"
          description="Create or join a trip to plan your daily schedule and packing checklist."
          condense={false}
          className="trekko-hairline-heading"
        />
        <EmptyState
          scene="inbox"
          title="No active trip selected"
          description="Start a new trip or enter a 6-character invite code to build an itinerary."
          action={{
            label: "Create a trip",
            onAction: () => setTripModalOpen(true),
          }}
          secondaryAction={{
            label: "Join with 6-character code",
            onAction: () => setJoinModalOpen(true),
          }}
          className="!bg-card rounded-[22px] border border-border"
        />
      </div>
    );
  }

  const baseCurrency = activeTrip.baseCurrency ?? "INR";
  const dayExpenses = currentDay
    ? activeTrip.expenses
        .map((e) => normalizeExpenseRecord(e, baseCurrency))
        .filter((e) => e.dayNumber === currentDay.dayNumber)
    : [];
  const daySpentBaseMinor = dayExpenses
    .filter((e) => !e.isPersonal)
    .reduce((acc, e) => acc + (e.baseAmountMinor ?? 0), 0);

  const stagePoints: TimelinePoint[] = (() => {
    if (!currentDay || currentDay.stops.length === 0) {
      return [
        { time: "09:00", stage: "stay", value: 30, detail: "Morning" },
        { time: "18:00", stage: "explore", value: 70, detail: "Evening" },
      ];
    }
    if (currentDay.stops.length === 1) {
      const only = currentDay.stops[0];
      return [
        { time: only.time, stage: only.kind, value: only.energy, detail: only.title },
        { time: "20:00", stage: "stay", value: 28, detail: "Rest" },
      ];
    }
    return currentDay.stops.map((s) => ({
      time: s.time,
      stage: s.kind,
      value: s.energy,
      detail: `${s.title} · ${s.location}`,
    }));
  })();

  const totalHrs = (() => {
    if (!currentDay) return "0:00";
    const sum = currentDay.stops.reduce((acc, s) => acc + s.durationHrs, 0);
    const hrs = Math.floor(sum);
    const mins = Math.round((sum - hrs) * 60);
    return `${hrs}:${String(mins).padStart(2, "0")}`;
  })();

  const packingLists: TaskList[] = [
    { id: "bookings", title: "Bookings & IDs", color: ["var(--elevated)", "var(--input)"] as [string, string] },
    { id: "bag", title: "Bag & Essentials", color: ["var(--input)", "var(--text-muted)"] as [string, string] },
    { id: "group", title: "Shared Gear", color: ["var(--elevated)", "var(--border)"] as [string, string] },
  ].map((g) => ({
    id: g.id as PackingTask["listId"],
    title: g.title,
    color: g.color,
    tasks: activeTrip.packingTasks
      .filter((t) => t.listId === g.id)
      .map((t) => {
        const assignee = activeTrip.members.find((m) => m.id === t.assigneeId);
        return {
          id: t.id,
          label: t.label,
          done: t.done,
          due: t.due,
          late: t.late,
          assignee: assignee
            ? { name: assignee.name, src: assignee.avatar }
            : undefined,
        };
      }),
  }));

  return (
    <div className="flex flex-col gap-7">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="font-heading text-[30px] font-bold tracking-[-0.02em] text-foreground">
              <InlineEdit
                label="Trip name"
                value={activeTrip.name}
                onSave={(next) => renameTrip(activeTrip.id, next)}
              />
            </h1>
            <Badge tone="primary" size="sm">
              {`Code ${activeTrip.joinCode}`}
            </Badge>
          </div>
          <p className="mt-1 text-[13.5px] text-muted-foreground">
            Day-by-day stops in {activeTrip.destination}. Click the title or notes to edit.
          </p>
        </div>

        <Button
          variant="primary"
          size="md"
          icon={<PlusIcon size={15} />}
          onClick={() => setStopDialogOpen(true)}
        >
          Add stop
        </Button>
      </div>

      <div className="overflow-x-auto pb-1">
        <LiquidTabs
          label="Itinerary days"
          size="md"
          value={String(currentDay?.dayNumber ?? 1)}
          onValueChange={(v) => setSelectedDayNum(Number(v))}
          tabs={activeTrip.days.map((d) => ({
            value: String(d.dayNumber),
            label: `Day ${d.dayNumber}`,
          }))}
        />
      </div>

      {currentDay && (
        <section
          key={currentDay.dayNumber}
          className={`${dayDir === "fwd" ? "trekko-page-enter" : "trekko-page-enter-back"} grid grid-cols-1 gap-5 lg:grid-cols-12`}
        >
          <div className="trekko-stagger flex flex-col gap-4 lg:col-span-7" style={{ "--stagger": 1 } as React.CSSProperties}>
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-border bg-card p-4">
              <div className="flex items-center gap-3.5">
                <div className="grid size-11 shrink-0 place-items-center rounded-xl bg-primary font-heading text-[17px] font-bold text-primary-foreground tabular-nums">
                  {currentDay.dayBadge}
                </div>
                <div>
                  <h2 className="font-heading text-[18px] font-bold tracking-[-0.01em]">
                    {currentDay.title}
                  </h2>
                  <p className="text-[12px] text-muted-foreground">
                    {currentDay.subtitle} · {currentDay.stops.length}{" "}
                    {currentDay.stops.length === 1 ? "stop" : "stops"} ·{" "}
                    <span className="font-medium text-foreground tabular-nums">
                      Spent{" "}
                      {formatTripMoneyMinor(
                        daySpentBaseMinor,
                        baseCurrency,
                        currency
                      )}
                    </span>
                  </p>
                </div>
              </div>

              <SegmentedControl
                label="Stop view mode"
                size="sm"
                value={viewMode}
                onValueChange={(v) => setViewMode(v as "timeline" | "reorder")}
                options={[
                  { value: "timeline", label: "Timeline" },
                  { value: "reorder", label: "Reorder" },
                ]}
              />
            </div>

            {currentDay.stops.length === 0 ? (
              <EmptyState
                scene="inbox"
                title={`No stops planned for Day ${currentDay.dayNumber}`}
                description="Add places to visit, restaurants, stays, or transit legs."
                action={{
                  label: "Add first stop",
                  onAction: () => setStopDialogOpen(true),
                }}
                className="!bg-card rounded-[22px] border border-border"
              />
            ) : viewMode === "timeline" ? (
              <div className="rounded-2xl border border-border bg-card p-5">
                <div className="relative flex flex-col">
                  {currentDay.stops.map((stop, idx) => {
                    const isLast = idx === currentDay.stops.length - 1;
                    return (
                      <div
                        key={stop.id}
                        className={cn(
                          "relative flex items-start gap-4 pb-6 pl-6",
                          !isLast && "border-l border-primary/25 ml-3",
                          isLast && "pb-1 ml-3 border-l border-transparent"
                        )}
                      >
                        <span
                          aria-hidden
                          className={cn(
                            "absolute -left-[5px] top-2 size-2.5 rounded-full ring-4 ring-card transition-colors",
                            stop.done ? "bg-primary" : "bg-primary/40"
                          )}
                        />

                        <StopKindBadge kind={stop.kind} done={stop.done} />

                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span
                              className={cn(
                                "text-[14.5px] font-semibold transition-colors",
                                stop.done
                                  ? "line-through text-muted-foreground"
                                  : "text-foreground"
                              )}
                            >
                              {stop.title}
                            </span>
                            {stop.estimatedINR > 0 && (
                              <Badge tone="neutral" size="sm">
                                {formatMoney(stop.estimatedINR, currency)}
                              </Badge>
                            )}
                          </div>

                          <div className="mt-1 flex flex-wrap items-center gap-3 text-[12px] text-muted-foreground">
                            <span className="inline-flex items-center gap-1 tabular-nums">
                              <ClockIcon size={12} />
                              {stop.time}
                            </span>
                            <span className="inline-flex items-center gap-1">
                              <MapPinIcon size={12} />
                              {stop.location}
                            </span>
                            <button
                              type="button"
                              onClick={() =>
                                openAddExpense({
                                  dayNumber: currentDay.dayNumber,
                                  linkedStopId: stop.id,
                                  title: stop.title,
                                  originalAmountMajor:
                                    stop.estimatedINR > 0
                                      ? convertINR(stop.estimatedINR, baseCurrency)
                                      : undefined,
                                })
                              }
                              className="inline-flex items-center gap-1 rounded-full border border-border bg-muted/50 px-2 py-0.5 text-[11px] font-medium text-primary hover:bg-primary hover:text-primary-foreground transition-colors cursor-pointer"
                            >
                              <WalletIcon size={11} />
                              Log expense
                            </button>
                          </div>
                        </div>

                        <Checkbox
                          checked={stop.done}
                          onCheckedChange={() =>
                            toggleStopDone(currentDay.dayNumber, stop.id)
                          }
                          aria-label={`Mark ${stop.title} as done`}
                        />
                      </div>
                    );
                  })}
                </div>
              </div>
            ) : (
              <SortableList
                label={`Reorder Day ${currentDay.dayNumber} stops`}
                items={currentDay.stops}
                onReorder={(next) => reorderStops(currentDay.dayNumber, next)}
                getLabel={(s) => s.title}
                sorts={[
                  {
                    label: "By time",
                    compare: (a, b) => a.time.localeCompare(b.time),
                  },
                  {
                    label: "By cost",
                    compare: (a, b) => b.estimatedINR - a.estimatedINR,
                  },
                ]}
                renderItem={(stop) => (
                  <div className="flex items-center justify-between gap-3 w-full">
                    <div className="min-w-0">
                      <div className="truncate text-[13.5px] font-semibold text-foreground">
                        {stop.title}
                      </div>
                      <div className="text-[11.5px] text-muted-foreground tabular-nums">
                        {stop.time} · {stop.location}
                      </div>
                    </div>
                    <Badge tone="neutral" size="sm">
                      {stop.estimatedINR > 0
                        ? formatMoney(stop.estimatedINR, currency)
                        : "Free"}
                    </Badge>
                  </div>
                )}
              />
            )}

            {/* Day X Logged Expenses Card */}
            <div className="rounded-2xl border border-border bg-card p-4 flex flex-col gap-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="font-heading text-[16px] font-bold">
                    Day {currentDay.dayNumber} expenses ({dayExpenses.length})
                  </h3>
                  <p className="text-[11.5px] text-muted-foreground tabular-nums">
                    Shared spent:{" "}
                    <strong className="text-foreground">
                      {formatTripMoneyMinor(
                        daySpentBaseMinor,
                        baseCurrency,
                        currency
                      )}
                    </strong>{" "}
                    {currentDay.plannedBudgetINR > 0 && (
                      <>
                        · Est. budget {formatMoney(currentDay.plannedBudgetINR, currency)}
                      </>
                    )}
                  </p>
                </div>
                <div className="flex items-center gap-1.5">
                  {dayExpenses.length > 0 && (
                    <Button
                      size="xs"
                      variant="ghost"
                      onClick={() => setActiveTab("expenses")}
                    >
                      View all
                    </Button>
                  )}
                  <Button
                    size="xs"
                    variant="secondary"
                    icon={<PlusIcon size={12} />}
                    onClick={() =>
                      openAddExpense({ dayNumber: currentDay.dayNumber })
                    }
                  >
                    Add Day {currentDay.dayNumber} expense
                  </Button>
                </div>
              </div>

              {dayExpenses.length === 0 ? (
                <p className="rounded-xl border border-dashed border-border bg-muted/20 px-3 py-3 text-center text-[12px] text-muted-foreground">
                  No expenses logged for Day {currentDay.dayNumber} yet. Log from any stop above or tap Add.
                </p>
              ) : (
                <div className="divide-y divide-border rounded-xl border border-border overflow-hidden">
                  {dayExpenses.map((exp) => {
                    const payer = activeTrip.members.find((m) => m.id === exp.paidById);
                    const splitLabel = exp.isPersonal
                      ? "Personal"
                      : `${exp.splitWithIds.length} split · ${exp.splitMethod ?? "equal"}`;
                    return (
                      <div
                        key={exp.id}
                        role="button"
                        tabIndex={0}
                        onClick={() => {
                          setEditingExpense(exp);
                          setExpenseModalOpen(true);
                        }}
                        onKeyDown={(e) => {
                          if (e.key === "Enter" || e.key === " ") {
                            e.preventDefault();
                            setEditingExpense(exp);
                            setExpenseModalOpen(true);
                          }
                        }}
                        className="flex items-center justify-between gap-3 bg-background/50 px-3 py-2.5 text-left hover:bg-muted/40 transition-colors cursor-pointer"
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <CategoryIconBadge
                            category={exp.category}
                            customCategories={activeTrip.customCategories}
                            className="size-8"
                          />
                          <div className="min-w-0">
                            <div className="truncate text-[13px] font-semibold text-foreground">
                              {exp.title}
                            </div>
                            <div className="truncate text-[11px] text-muted-foreground">
                              {payer?.isSelf ? "You paid" : `${payer?.name ?? "Member"} paid`} ·{" "}
                              {splitLabel}
                            </div>
                          </div>
                        </div>
                        <div className="text-right tabular-nums shrink-0">
                          <div className="text-[13px] font-bold text-foreground">
                            {formatTripMoneyMinor(
                              exp.baseAmountMinor ?? 0,
                              baseCurrency,
                              currency
                            )}
                          </div>
                          {ledger.netByMemberBaseMinor[ledger.selfId] !== undefined && (
                            <div className="text-[10.5px] text-muted-foreground">
                              Tap to edit split
                            </div>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>

          <div className="flex flex-col gap-5 lg:col-span-5">
            <StageTimeline
              title={`Day ${currentDay.dayNumber} pacing`}
              icon={<CompassIcon size={15} />}
              total={totalHrs}
              caption="hrs scheduled"
              stages={TIMELINE_STAGES}
              points={stagePoints}
              tone="var(--elevated)"
              accent="var(--primary)"
            />

            <div className="rounded-2xl border border-border bg-card p-4">
              <div className="mb-1.5 flex items-center justify-between">
                <h3 className="font-heading text-[15px] font-bold">Trip notes</h3>
                <span className="text-[11px] text-muted-foreground">Click to edit</span>
              </div>
              <div className="text-[13px] leading-relaxed text-muted-foreground">
                <InlineEdit
                  label="Trip notes"
                  wrap
                  value={activeTrip.notes}
                  onSave={(val) => updateTripNotes(activeTrip.id, val)}
                />
              </div>
            </div>

            <TaskCard
              lists={packingLists}
              onToggle={(listId, taskId, done) =>
                togglePackingTask(listId as PackingTask["listId"], taskId, done)
              }
              onAdd={(listId, label) =>
                addPackingTask(listId as PackingTask["listId"], label)
              }
              className="!bg-card rounded-[22px] border border-border"
            />
          </div>
        </section>
      )}

      <AddStopDialog
        open={stopDialogOpen}
        onOpenChange={setStopDialogOpen}
        dayNumber={currentDay?.dayNumber ?? 1}
      />
    </div>
  );
}
