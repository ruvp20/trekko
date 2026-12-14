import * as React from "react";
import { ActivityRings, type RingDay, type RingGoal } from "@/components/activity-rings";
import { Badge } from "@/components/badge";
import { Button } from "@/components/button";
import { DonutChart } from "@/components/donut-chart";
import { EmptyState } from "@/components/empty-state";
import { ArrowUpRightIcon } from "@/components/icons/arrow-up-right";
import { CalendarIcon } from "@/components/icons/calendar";
import { CameraIcon } from "@/components/icons/camera";
import { ClockIcon } from "@/components/icons/clock";
import { CompassIcon } from "@/components/icons/compass";
import { LiveTrendIcon } from "@/components/icons/live-trend";
import { MapPinIcon } from "@/components/icons/map-pin";
import { PlusIcon } from "@/components/icons/plus";
import { TrashIcon } from "@/components/icons/trash";
import { UsersIcon } from "@/components/icons/users";
import { WalletIcon } from "@/components/icons/wallet";
import { NumberRoll } from "@/components/number-roll";
import { PillarChart, type PillarRange } from "@/components/pillar-chart";
import { SegmentedControl } from "@/components/segmented-control";
import { CategoryIconBadge } from "@/components/planner/category-icon";
import { ShareInviteDialog } from "@/components/planner/modals";
import { toast } from "@/components/toast-stack";
import { CURRENCIES } from "@/data/constants";
import { compressCoverPhoto } from "@/lib/image-utils";
import {
  getSelfExpenseDeltaMinor,
  normalizeExpenseRecord,
} from "@/lib/expense-engine";
import {
  computeCategoryBreakdown,
  computeGroupLedger,
  convertINR,
  daysUntilTrip,
  formatMoney,
  formatTripDateSpan,
  formatTripMoneyMinor,
  getActiveTripMembers,
  getCurrencyFormatOptions,
} from "@/lib/trip-math";
import { cn } from "@/lib/utils";
import { useTrips } from "@/context/trip-context";

export function HomePage() {
  const {
    activeTrip,
    currency,
    setActiveTab,
    setExpenseModalOpen,
    setTripModalOpen,
    setJoinModalOpen,
    setEditingExpense,
    updateTripCover,
  } = useTrips();

  const [donutVariant, setDonutVariant] = React.useState<"gauge" | "donut">("gauge");
  const [inviteOpen, setInviteOpen] = React.useState(false);
  const heroCoverRef = React.useRef<HTMLInputElement>(null);

  const handleCoverPick = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file || !activeTrip) return;
    try {
      const dataUrl = await compressCoverPhoto(file);
      updateTripCover(activeTrip.id, dataUrl);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not upload cover photo");
    }
  };

  const cfg = CURRENCIES[currency];
  const moneyFormat = React.useMemo(() => getCurrencyFormatOptions(currency), [currency]);

  const ledger = React.useMemo(
    () => (activeTrip ? computeGroupLedger(activeTrip) : null),
    [activeTrip]
  );

  const categories = React.useMemo(
    () => (activeTrip ? computeCategoryBreakdown(activeTrip, currency) : []),
    [activeTrip, currency]
  );

  if (!activeTrip || !ledger) {
    return (
      <div className="flex flex-col gap-7 py-4">
        <div className="trekko-stagger max-w-xl" style={{ "--stagger": 0 } as React.CSSProperties}>
          <h1 className="font-heading text-[34px] sm:text-[40px] font-bold leading-[1.12] tracking-[-0.03em] text-foreground">
            Your next escape
            <br />
            starts here.
          </h1>
          <p className="mt-2.5 text-[14.5px] leading-relaxed text-muted-foreground">
            Plan daily itineraries, track budgets, and invite friends with a 6-character code.
          </p>
        </div>

        <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
          <div className="trekko-stagger lg:col-span-7" style={{ "--stagger": 1 } as React.CSSProperties}>
            <EmptyState
              scene="inbox"
              title="No trips yet"
              description="Start a fresh getaway or join a friend's trip using their 6-character invite code."
              action={{
                label: "Create a trip",
                onAction: () => setTripModalOpen(true),
              }}
              secondaryAction={{
                label: "Join with 6-character code",
                onAction: () => setJoinModalOpen(true),
              }}
              className="!bg-card h-full rounded-[22px] border border-border"
            />
          </div>

          <div
            className="trekko-stagger flex flex-col justify-between gap-4 rounded-[22px] bg-[#06402B] p-6 text-white shadow-[0_14px_38px_rgba(6,64,43,0.16)] lg:col-span-5"
            style={{ "--stagger": 2 } as React.CSSProperties}
          >
            <div>
              <span className="inline-flex items-center gap-1.5 rounded-full border border-white/25 bg-white/10 px-3 py-1 text-[10.5px] font-semibold tracking-[0.05em] uppercase">
                How trekko works
              </span>
              <h2 className="mt-4 font-heading text-[24px] font-bold leading-tight">
                One space for your whole crew.
              </h2>
              <ul className="mt-4 flex flex-col gap-3 text-[13px] text-white/85">
                <li className="flex items-start gap-2.5">
                  <MapPinIcon size={15} className="mt-0.5 shrink-0 text-[#E9B45C]" />
                  <span>Create a trip to get a randomized 6-character invite code.</span>
                </li>
                <li className="flex items-start gap-2.5">
                  <CompassIcon size={15} className="mt-0.5 shrink-0 text-[#E9B45C]" />
                  <span>Map stops by day and check off shared packing lists.</span>
                </li>
                <li className="flex items-start gap-2.5">
                  <WalletIcon size={15} className="mt-0.5 shrink-0 text-[#E9B45C]" />
                  <span>Log group expenses and settle balances in one slide.</span>
                </li>
              </ul>
            </div>

            <div className="flex flex-wrap gap-2.5 pt-2">
              <Button
                variant="secondary"
                size="md"
                icon={<PlusIcon size={14} />}
                onClick={() => setTripModalOpen(true)}
                className="bg-white text-[#06402B] hover:bg-white/90"
              >
                New trip
              </Button>
              <Button
                variant="outline"
                size="md"
                icon={<UsersIcon size={14} />}
                onClick={() => setJoinModalOpen(true)}
                className="border-white/30 text-white hover:bg-white/10"
              >
                Join by code
              </Button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  const daysToGo = daysUntilTrip(activeTrip.startDate);
  const activeMembers = getActiveTripMembers(activeTrip);
  const budgetConverted = convertINR(activeTrip.budgetINR, currency);
  const netConverted = convertINR(Math.abs(ledger.selfNetINR), currency);
  const totalStops = activeTrip.days.reduce((acc, d) => acc + d.stops.length, 0);
  const doneStops = activeTrip.days.reduce(
    (acc, d) => acc + d.stops.filter((s) => s.done).length,
    0
  );
  const totalTasks = activeTrip.packingTasks.length;
  const doneTasks = activeTrip.packingTasks.filter((p) => p.done).length;

  const ringGoals: RingGoal[] = [
    { id: "stops", label: "Stops completed", goal: Math.max(1, totalStops) },
    { id: "prep", label: "Checklist done", goal: Math.max(1, totalTasks) },
    {
      id: "budget",
      label: "Budget spent",
      goal: Math.max(1, budgetConverted),
      format: moneyFormat,
    },
  ];

  const ringDays: RingDay[] = activeTrip.days.slice(0, 7).map((d, idx) => {
    const dayStopsDone = d.stops.filter((s) => s.done).length;
    const daySpent = activeTrip.expenses
      .filter((e) => e.dayNumber === d.dayNumber)
      .reduce((acc, e) => acc + e.amountINR, 0);
    return {
      key: `day-${d.dayNumber}`,
      label: `D${d.dayNumber}`,
      title: `Day ${d.dayNumber} · ${d.title}`,
      values: [
        dayStopsDone,
        idx === 0 ? doneTasks : Math.min(doneTasks, idx + 1),
        convertINR(daySpent, currency),
      ],
    };
  });

  const pillarRanges: PillarRange[] = [
    {
      id: "days",
      label: "D",
      name: "Trip days",
      total: Number(
        activeTrip.days
          .reduce(
            (acc, d) => acc + d.stops.reduce((sAcc, s) => sAcc + s.durationHrs, 0),
            0
          )
          .toFixed(1)
      ),
      bars: activeTrip.days.map((d) => ({
        label: `D${d.dayNumber}`,
        value: Number(
          (d.stops.reduce((acc, s) => acc + s.durationHrs, 0) || 0.5).toFixed(1)
        ),
        detail: `${d.title} · ${d.stops.length} stops`,
      })),
    },
    {
      id: "stops",
      label: "S",
      name: "Stops per day",
      total: totalStops,
      bars: activeTrip.days.map((d) => ({
        label: `D${d.dayNumber}`,
        value: d.stops.length || 0,
        detail: `${d.stops.length} scheduled`,
      })),
    },
  ];

  const statusTag =
    activeTrip.status === "upcoming"
      ? "UPCOMING TRIP"
      : activeTrip.status === "planning"
        ? "PLANNING"
        : "COMPLETED";

  return (
    <div className="flex flex-col gap-7">
      {/* Greeting + Hero Trip Banner */}
      <section className="grid grid-cols-1 gap-5 lg:grid-cols-12 lg:items-stretch">
        <div className="trekko-stagger flex flex-col justify-between gap-5 lg:col-span-5" style={{ "--stagger": 0 } as React.CSSProperties}>
          <div>
            <h1 className="font-heading text-[30px] sm:text-[34px] font-bold leading-[1.14] tracking-[-0.03em] text-foreground">
              Your next escape
              <br />
              starts here.
            </h1>
            <p className="mt-2 text-[14px] text-muted-foreground">
              A little planning. A lot of memories.
            </p>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="rounded-2xl border border-border bg-card p-4 flex flex-col justify-between gap-2">
              <div className="flex items-center gap-1.5 text-[12px] text-muted-foreground font-medium">
                <LiveTrendIcon size={14} value={0.75} className="text-primary" />
                Trip budget
              </div>
              <div className="font-heading text-[24px] font-bold tracking-[-0.02em] tabular-nums text-foreground">
                <NumberRoll
                  value={budgetConverted}
                  format={moneyFormat}
                  locales={cfg.locale}
                />
              </div>
              <div className="text-[11.5px] text-muted-foreground tabular-nums">
                {formatMoney(Math.max(0, ledger.remainingINR), currency)} left
              </div>
            </div>

            <div className="rounded-2xl border border-border bg-card p-4 flex flex-col justify-between gap-2">
              <div className="flex items-center gap-1.5 text-[12px] text-muted-foreground font-medium">
                <ClockIcon size={14} className="text-primary" />
                Days to go
              </div>
              <div className="font-heading text-[24px] font-bold tracking-[-0.02em] tabular-nums text-foreground">
                <NumberRoll value={daysToGo} suffix=" days" />
              </div>
              <div className="text-[11.5px] text-muted-foreground">
                {doneStops}/{totalStops || 0} stops done
              </div>
            </div>
          </div>

          <div>
            <div className="mb-2.5 flex items-center justify-between">
              <h2 className="font-heading text-[17px] font-bold tracking-[-0.01em]">
                Quick actions
              </h2>
              <span className="text-[12px] text-muted-foreground tabular-nums">
                Net:{" "}
                <strong className="font-semibold text-primary">
                  {ledger.selfNetINR >= 0 ? "+" : "-"}
                  <NumberRoll
                    value={netConverted}
                    format={moneyFormat}
                    locales={cfg.locale}
                  />
                </strong>
              </span>
            </div>
            <div className="grid grid-cols-3 gap-2.5">
              <button
                type="button"
                onClick={() => setExpenseModalOpen(true)}
                className="trekko-card-hover group flex flex-col items-center justify-center gap-2 rounded-2xl border border-border bg-card px-2 py-3.5 text-center hover:border-primary/35 hover:bg-secondary/35 cursor-pointer"
              >
                <span className="grid size-9 place-items-center rounded-xl bg-secondary text-primary transition-colors group-hover:bg-primary group-hover:text-primary-foreground">
                  <PlusIcon size={16} />
                </span>
                <span className="text-[12px] font-semibold text-foreground">
                  Add expense
                </span>
              </button>

              <button
                type="button"
                onClick={() => setActiveTab("plan")}
                className="trekko-card-hover group flex flex-col items-center justify-center gap-2 rounded-2xl border border-border bg-card px-2 py-3.5 text-center hover:border-primary/35 hover:bg-secondary/35 cursor-pointer"
              >
                <span className="grid size-9 place-items-center rounded-xl bg-secondary text-primary transition-colors group-hover:bg-primary group-hover:text-primary-foreground">
                  <CompassIcon size={16} />
                </span>
                <span className="text-[12px] font-semibold text-foreground">
                  View plan
                </span>
              </button>

              <button
                type="button"
                onClick={() => setInviteOpen(true)}
                className="trekko-card-hover group flex flex-col items-center justify-center gap-2 rounded-2xl border border-border bg-card px-2 py-3.5 text-center hover:border-primary/35 hover:bg-secondary/35 cursor-pointer"
              >
                <span className="grid size-9 place-items-center rounded-xl bg-secondary text-primary transition-colors group-hover:bg-primary group-hover:text-primary-foreground">
                  <UsersIcon size={16} />
                </span>
                <span className="text-[12px] font-semibold text-foreground">
                  Invite code
                </span>
              </button>
            </div>
          </div>
        </div>

        {/* Hero Trip Card */}
        <div
          role="button"
          tabIndex={0}
          onClick={() => setActiveTab("plan")}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === " ") {
              e.preventDefault();
              setActiveTab("plan");
            }
          }}
          className="trekko-stagger trekko-card-hover group relative min-h-[240px] lg:min-h-full lg:col-span-7 overflow-hidden rounded-[22px] bg-[#06402B] text-white shadow-[0_14px_38px_rgba(6,64,43,0.16)] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          style={
            {
              "--stagger": 1,
              ...(activeTrip.heroImage
                ? {}
                : {
                    backgroundImage:
                      "radial-gradient(circle at 82% 18%, rgba(233, 180, 92, 0.24), transparent 44%), radial-gradient(circle at 18% 82%, rgba(47, 166, 119, 0.35), transparent 52%), linear-gradient(145deg, #06402B 0%, #0A5338 58%, #042D1E 100%)",
                  }),
            } as React.CSSProperties
          }
        >
          {activeTrip.heroImage && (
            <>
              <img
                src={activeTrip.heroImage}
                alt={activeTrip.name}
                className="absolute inset-0 h-full w-full object-cover transition-transform duration-500 group-hover:scale-[1.03]"
              />
              <div
                aria-hidden="true"
                className="absolute inset-0 bg-gradient-to-t from-[#042D1E]/90 via-[#042D1E]/40 to-[#042D1E]/55"
              />
            </>
          )}
          <input
            ref={heroCoverRef}
            type="file"
            accept="image/*"
            onChange={(e) => void handleCoverPick(e)}
            className="sr-only"
          />
          <div className="relative z-10 flex h-full flex-col justify-between p-5 sm:p-6">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="inline-flex items-center gap-2 rounded-full border border-white/30 bg-white/12 px-3 py-1 text-[10.5px] font-bold tracking-[0.05em] backdrop-blur-md">
                {statusTag} · {activeMembers.length}{" "}
                {activeMembers.length === 1 ? "MEMBER" : "MEMBERS"}
              </span>
              <div
                className="flex items-center gap-1.5"
                onClick={(e) => e.stopPropagation()}
              >
                <button
                  type="button"
                  onClick={() => heroCoverRef.current?.click()}
                  className="inline-flex items-center gap-1 rounded-full border border-white/25 bg-black/25 px-2.5 py-1 text-[11px] font-medium text-white backdrop-blur-md transition-colors hover:bg-black/45 cursor-pointer"
                >
                  <CameraIcon size={12} />
                  {activeTrip.heroImage ? "Change cover" : "Add cover"}
                </button>
                {activeTrip.heroImage && (
                  <button
                    type="button"
                    aria-label="Remove cover photo"
                    onClick={() => updateTripCover(activeTrip.id, undefined)}
                    className="grid size-6 place-items-center rounded-full border border-white/25 bg-black/25 text-white backdrop-blur-md transition-colors hover:bg-black/45 cursor-pointer"
                  >
                    <TrashIcon size={11} />
                  </button>
                )}
                <Badge
                  tone="neutral"
                  className="bg-white/15 text-white border-white/25 backdrop-blur-md tabular-nums"
                >
                  {`Code ${activeTrip.joinCode}`}
                </Badge>
              </div>
            </div>

            <div className="flex items-end justify-between gap-4">
              <div>
                <div className="font-heading text-[30px] sm:text-[36px] font-bold leading-tight tracking-[-0.02em]">
                  {activeTrip.name}
                </div>
                <div className="mt-1.5 flex flex-wrap items-center gap-4 text-[12.5px] text-white/85">
                  <span className="inline-flex items-center gap-1.5">
                    <MapPinIcon size={14} />
                    {activeTrip.destination}
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <CalendarIcon size={14} />
                    {formatTripDateSpan(activeTrip.startDate, activeTrip.endDate)}
                  </span>
                </div>
              </div>

              <span className="grid size-10 shrink-0 place-items-center rounded-full bg-white text-[#06402B] shadow-sm transition-transform duration-300 group-hover:translate-x-0.5 group-hover:-translate-y-0.5">
                <ArrowUpRightIcon size={18} />
              </span>
            </div>
          </div>
        </div>
      </section>

      {/* Focused Essential Charts: DonutChart, ActivityRings, PillarChart */}
      <section className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        <div className="trekko-stagger lg:col-span-4" style={{ "--stagger": 2 } as React.CSSProperties}>
          <DonutChart
            variant={donutVariant}
            title="Budget breakdown"
            description={`Out of ${formatMoney(activeTrip.budgetINR, currency)} cap`}
            centerLabel={donutVariant === "gauge" ? "Spent" : "Total"}
            max={donutVariant === "gauge" ? budgetConverted : undefined}
            data={
              categories.length > 0
                ? categories
                : [{ id: "empty", label: "No spending yet", value: 0 }]
            }
            format={moneyFormat}
            locales={cfg.locale}
            className="h-full !bg-card"
            action={
              <SegmentedControl
                label="Chart style"
                size="sm"
                value={donutVariant}
                onValueChange={(v) => setDonutVariant(v as "gauge" | "donut")}
                options={[
                  { value: "gauge", label: "Gauge" },
                  { value: "donut", label: "Ring" },
                ]}
              />
            }
          />
        </div>

        <div className="trekko-stagger lg:col-span-4" style={{ "--stagger": 3 } as React.CSSProperties}>
          <ActivityRings
            goals={ringGoals}
            days={ringDays}
            locales={cfg.locale}
            className="h-full !bg-card"
          />
        </div>

        <div className="trekko-stagger lg:col-span-4" style={{ "--stagger": 4 } as React.CSSProperties}>
          <PillarChart
            title="Trip rhythm"
            unit={pillarRanges[0].id === "days" ? " hrs" : ""}
            tone="#06402B"
            accent="#E9B45C"
            ranges={pillarRanges}
            className="h-full"
          />
        </div>
      </section>

      {/* Recent Expenses */}
      <section className="trekko-stagger" style={{ "--stagger": 5 } as React.CSSProperties}>
        <div className="mb-3 flex items-center justify-between">
          <h2 className="font-heading text-[20px] font-bold tracking-[-0.02em]">
            Recent expenses
          </h2>
          <Button
            variant="link"
            size="sm"
            onClick={() => setActiveTab("expenses")}
            icon={<WalletIcon size={14} />}
          >
            See all
          </Button>
        </div>

        {activeTrip.expenses.length === 0 ? (
          <EmptyState
            scene="inbox"
            title="No expenses yet"
            description="Log shared stays, transport, or meals to track balances."
            action={{
              label: "Add first expense",
              onAction: () => setExpenseModalOpen(true),
            }}
            className="!bg-card rounded-[22px] border border-border"
          />
        ) : (
          <div className="overflow-hidden rounded-2xl border border-border bg-card divide-y divide-border">
            {activeTrip.expenses.slice(0, 4).map((raw) => {
              const baseCur = activeTrip.baseCurrency ?? "INR";
              const exp = normalizeExpenseRecord(raw, baseCur);
              const selfId =
                activeTrip.members.find((m) => m.isSelf)?.id ??
                activeTrip.members[0]?.id ??
                "usr-self";
              const payer = activeTrip.members.find((m) => m.id === exp.paidById);
              const payerLabel =
                payer?.id === selfId || payer?.isSelf ? "You paid" : `${payer?.name ?? "Member"} paid`;
              const delta = getSelfExpenseDeltaMinor(exp, selfId, baseCur);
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
                  className="flex items-center gap-3.5 px-4 py-3.5 transition-[background-color,transform] duration-200 hover:bg-muted/35 active:scale-[0.992] cursor-pointer"
                >
                  <CategoryIconBadge
                    category={exp.category}
                    customCategories={activeTrip.customCategories}
                  />
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-[13.5px] font-semibold text-foreground">
                      {exp.title}
                    </div>
                    <div className="truncate text-[11.5px] text-muted-foreground">
                      {payerLabel} · {exp.subCategory} · {exp.dateLabel}
                    </div>
                  </div>
                  <div className="text-right tabular-nums">
                    <div className="text-[13.5px] font-bold text-foreground">
                      {formatTripMoneyMinor(
                        exp.baseAmountMinor ?? 0,
                        baseCur,
                        currency
                      )}
                    </div>
                    <div
                      className={cn(
                        "text-[11px] font-semibold",
                        exp.isPersonal
                          ? "text-muted-foreground"
                          : delta.netMinor > 0
                            ? "text-[#16794F]"
                            : delta.netMinor < 0
                              ? "text-[#C0362C]"
                              : "text-muted-foreground"
                      )}
                    >
                      {exp.isPersonal
                        ? "Personal"
                        : delta.netMinor > 0
                          ? `You lent ${formatTripMoneyMinor(delta.netMinor, baseCur, currency)}`
                          : delta.netMinor < 0
                            ? `You borrowed ${formatTripMoneyMinor(Math.abs(delta.netMinor), baseCur, currency)}`
                            : delta.involved
                              ? `Share ${formatTripMoneyMinor(delta.shareMinor, baseCur, currency)}`
                              : "Not involved"}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      <ShareInviteDialog
        trip={activeTrip}
        open={inviteOpen}
        onOpenChange={setInviteOpen}
      />
    </div>
  );
}
