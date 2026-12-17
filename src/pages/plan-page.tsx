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
import {
  StageTimeline,
  type TimelinePoint,
  type TimelineStage,
} from "@/components/stage-timeline";
import { TaskCard, type TaskList } from "@/components/task-card";
import {
  CategoryIconBadge,
  StopKindBadge,
} from "@/components/planner/category-icon";
import { AddStopDialog } from "@/components/planner/modals";
import {
  computeFinancialLedger,
  normalizeExpenseRecord,
} from "@/lib/expense-engine";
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
  const [viewMode, setViewMode] = React.useState<"timeline" | "reorder">(
    "timeline"
  );
  const [stopDialogOpen, setStopDialogOpen] = React.useState(false);
  const [dayDir, setDayDir] = React.useState<"fwd" | "back">("fwd");
  const [prevDayNum, setPrevDayNum] = React.useState(selectedDayNum);
  if (selectedDayNum !== prevDayNum) {
    setDayDir(selectedDayNum >= prevDayNum ? "fwd" : "back");
    setPrevDayNum(selectedDayNum);
  }

  const currentDay = activeTrip
    ? (activeTrip.days.find((d) => d.dayNumber === selectedDayNum) ??
      activeTrip.days[0])
    : undefined;
  const ledger = React.useMemo(
    () => (activeTrip ? computeFinancialLedger(activeTrip) : null),
    [activeTrip]
  );

  if (!activeTrip || !ledger) {
    return (
      <div className="trekko-page">
        <PageHeader
          title="Plan"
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
          className="rounded-[22px] border border-border !bg-card"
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
        {
          time: only.time,
          stage: only.kind,
          value: only.energy,
          detail: only.title,
        },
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
    {
      id: "bookings",
      title: "Bookings & IDs",
      color: ["var(--selected)", "var(--elevated)"] as [string, string],
    },
    {
      id: "bag",
      title: "Bag & Essentials",
      color: ["var(--elevated)", "var(--selected)"] as [string, string],
    },
    {
      id: "group",
      title: "Shared Gear",
      color: ["var(--elevated)", "var(--border)"] as [string, string],
    },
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
    <div className="trekko-page planner">
      <div className="plan-heading">
        <div className="min-w-0">
          <h1 className="font-heading text-[34px] leading-tight font-bold tracking-[-0.03em]">
            <InlineEdit
              label="Trip name"
              wrap
              value={activeTrip.name}
              onSave={(next) => renameTrip(activeTrip.id, next)}
            />
          </h1>
          <div className="mt-2 flex flex-wrap items-center gap-2 text-[13px] text-muted-foreground">
            <span>
              {activeTrip.destination} · {activeTrip.days.length}{" "}
              {activeTrip.days.length === 1 ? "day" : "days"}
            </span>
            <Badge
              tone="primary"
              size="sm"
            >{`Code ${activeTrip.joinCode}`}</Badge>
          </div>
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

      <div className="plan-days min-w-0">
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
          className={`${dayDir === "fwd" ? "trekko-page-enter" : "trekko-page-enter-back"} plan-layout`}
        >
          <div className="grid min-w-0 gap-4">
            <div className="desk-card plan-day">
              <div className="plan-day-head">
                <div className="flex items-center gap-3.5">
                  <div className="trekko-tile-icon font-heading text-base font-bold">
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
                  onValueChange={(v) =>
                    setViewMode(v as "timeline" | "reorder")
                  }
                  options={[
                    { value: "timeline", label: "Timeline" },
                    { value: "reorder", label: "Reorder" },
                  ]}
                />
              </div>

              {currentDay.stops.length === 0 ? (
                <button
                  type="button"
                  className="flex w-full cursor-pointer items-center gap-3 rounded-xl p-2 text-left hover:bg-muted"
                  onClick={() => setStopDialogOpen(true)}
                >
                  <span className="trekko-tile-icon">
                    <PlusIcon size={18} />
                  </span>
                  <span className="grid gap-1">
                    <strong className="text-sm text-primary">
                      Add first stop
                    </strong>
                    <span className="text-xs text-muted-foreground">
                      Add a place to visit, a meal, or a stay.
                    </span>
                  </span>
                </button>
              ) : viewMode === "timeline" ? (
                <div className="route-stops">
                  <div className="relative flex min-w-0 flex-col">
                    {currentDay.stops.map((stop, idx) => {
                      const isLast = idx === currentDay.stops.length - 1;
                      return (
                        <div
                          key={stop.id}
                          className={cn(
                            "relative flex items-start gap-3 pb-5 pl-5",
                            !isLast && "ml-3 border-l border-primary/25",
                            isLast && "ml-3 border-l border-transparent pb-1"
                          )}
                        >
                          <span
                            aria-hidden
                            className={cn(
                              "absolute top-2 -left-[5px] size-2.5 rounded-full ring-4 ring-card transition-colors",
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
                                    ? "text-muted-foreground line-through"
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
                                        ? convertINR(
                                            stop.estimatedINR,
                                            baseCurrency
                                          )
                                        : undefined,
                                  })
                                }
                                className="inline-flex cursor-pointer items-center gap-1 rounded-full border border-border bg-muted/50 px-2 py-0.5 text-[11px] font-medium text-primary transition-colors hover:bg-primary hover:text-primary-foreground"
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
                    <div className="flex w-full items-center justify-between gap-3">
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
            </div>
            <div className="desk-card grid min-w-0 gap-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="font-heading text-[16px] font-bold">
                    Expenses{" "}
                    <span className="group-count">{dayExpenses.length}</span>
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
                        · Est. budget{" "}
                        {formatMoney(currentDay.plannedBudgetINR, currency)}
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
                    Add expense
                  </Button>
                </div>
              </div>

              {dayExpenses.length === 0 ? (
                <p className="rounded-xl border border-dashed border-border bg-muted/20 px-3 py-3 text-center text-[12px] text-muted-foreground">
                  No expenses for Day {currentDay.dayNumber} yet.
                </p>
              ) : (
                <div className="divide-y divide-border overflow-hidden rounded-xl border border-border">
                  {dayExpenses.map((exp) => {
                    const payer = activeTrip.members.find(
                      (m) => m.id === exp.paidById
                    );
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
                        className="flex cursor-pointer items-center justify-between gap-3 bg-background/50 px-3 py-2.5 text-left transition-colors hover:bg-muted/40"
                      >
                        <div className="flex min-w-0 items-center gap-2.5">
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
                              {payer?.isSelf
                                ? "You paid"
                                : `${payer?.name ?? "Member"} paid`}{" "}
                              · {splitLabel}
                            </div>
                          </div>
                        </div>
                        <div className="shrink-0 text-right tabular-nums">
                          <div className="text-[13px] font-bold text-foreground">
                            {formatTripMoneyMinor(
                              exp.baseAmountMinor ?? 0,
                              baseCurrency,
                              currency
                            )}
                          </div>
                          {ledger.netByMemberBaseMinor[ledger.selfId] !==
                            undefined && (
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

          <div className="grid min-w-0 gap-4">
            <details className="desk-card day-pacing">
              <summary>
                Day pacing <span>{totalHrs} hrs scheduled</span>
              </summary>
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
            </details>
            <div className="desk-card">
              <div className="mb-1.5 flex items-center justify-between">
                <h3 className="font-heading text-[15px] font-bold">
                  Trip notes
                </h3>
                <span className="text-[11px] text-muted-foreground">
                  Select text to edit
                </span>
              </div>
              <div className="text-[13px] leading-relaxed text-muted-foreground">
                <InlineEdit
                  label="Trip notes"
                  placeholder="Add a note…"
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
              className="packing-card"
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
