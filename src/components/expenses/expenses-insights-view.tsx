import * as React from "react";
import { BalanceMeter } from "@/components/balance-meter";
import { DonutChart } from "@/components/donut-chart";
import { PillarChart, type PillarRange } from "@/components/pillar-chart";
import { Progress } from "@/components/progress";
import { SegmentedControl } from "@/components/segmented-control";
import { Select } from "@/components/select";
import { ShareBar, type ShareBarItem } from "@/components/share-bar";
import { CURRENCIES, EXPENSE_CATEGORIES } from "@/data/constants";
import {
  mergeTripCategories,
  normalizeCategoryId,
  normalizeExpenseRecord,
  type FinancialLedgerResult,
} from "@/lib/expense-engine";
import {
  formatTripMoneyMinor,
  getCurrencyFormatOptions,
  toDisplayMajorFromBaseMinor,
} from "@/lib/trip-math";
import type { CurrencyCode, Trip } from "@/types/trip";

export function ExpensesInsightsView({
  trip,
  ledger,
  displayCurrency,
}: {
  trip: Trip;
  ledger: FinancialLedgerResult;
  displayCurrency: CurrencyCode;
}) {
  const baseCurrency = ledger.baseCurrency;
  const cfg = CURRENCIES[displayCurrency];
  const moneyFormat = React.useMemo(
    () => getCurrencyFormatOptions(displayCurrency),
    [displayCurrency]
  );

  const [categoryFilter, setCategoryFilter] = React.useState("all");
  const [memberFilter, setMemberFilter] = React.useState("all");
  const [typeFilter, setTypeFilter] = React.useState<
    "all" | "shared" | "personal" | "reimbursement"
  >("all");
  const [dayFilter, setDayFilter] = React.useState("all");
  const [donutMode, setDonutMode] = React.useState<"gauge" | "donut">("gauge");
  const [memberMetricMode, setMemberMetricMode] = React.useState<
    "paid" | "consumption"
  >("paid");

  const allCategories = React.useMemo(
    () => mergeTripCategories(EXPENSE_CATEGORIES, trip.customCategories),
    [trip.customCategories]
  );

  const filteredExpenses = React.useMemo(() => {
    return trip.expenses
      .map((e) => normalizeExpenseRecord(e, baseCurrency))
      .filter((exp) => {
        if (
          categoryFilter !== "all" &&
          normalizeCategoryId(exp.category) !== categoryFilter
        ) {
          return false;
        }
        if (dayFilter !== "all" && String(exp.dayNumber) !== dayFilter) {
          return false;
        }
        if (memberFilter !== "all") {
          const paid = (exp.payers ?? []).some((p) => p.memberId === memberFilter);
          const shared = exp.splitWithIds.includes(memberFilter);
          if (!paid && !shared) return false;
        }
        if (typeFilter === "shared" && (exp.isPersonal || exp.isReimbursement)) {
          return false;
        }
        if (typeFilter === "personal" && !exp.isPersonal) {
          return false;
        }
        if (typeFilter === "reimbursement" && !exp.isReimbursement) {
          return false;
        }
        return true;
      });
  }, [baseCurrency, categoryFilter, dayFilter, memberFilter, trip.expenses, typeFilter]);

  const categoryTotals = React.useMemo(() => {
    const map = new Map<string, number>();
    for (const exp of filteredExpenses) {
      if (typeFilter !== "personal" && exp.isPersonal && typeFilter === "all") {
        // Group analytics charts track shared/reimbursement unless personal selected
        continue;
      }
      const id = normalizeCategoryId(exp.category);
      map.set(id, (map.get(id) ?? 0) + (exp.baseAmountMinor ?? 0));
    }
    return Array.from(map.entries())
      .map(([id, minor]) => ({
        id,
        label: allCategories.find((c) => c.id === id)?.label ?? id,
        minor,
        value: Math.round(toDisplayMajorFromBaseMinor(minor, baseCurrency, displayCurrency)),
      }))
      .filter((c) => c.value > 0)
      .sort((a, b) => b.minor - a.minor);
  }, [allCategories, baseCurrency, displayCurrency, filteredExpenses, typeFilter]);

  const dayTotals = React.useMemo(() => {
    return trip.days.map((d) => {
      const minor = filteredExpenses
        .filter((e) => e.dayNumber === d.dayNumber && (typeFilter === "personal" || !e.isPersonal))
        .reduce((acc, e) => acc + (e.baseAmountMinor ?? 0), 0);
      return {
        dayNumber: d.dayNumber,
        label: `D${d.dayNumber}`,
        title: `Day ${d.dayNumber} · ${d.title}`,
        minor,
        value: Math.round(toDisplayMajorFromBaseMinor(minor, baseCurrency, displayCurrency)),
      };
    });
  }, [baseCurrency, displayCurrency, filteredExpenses, trip.days, typeFilter]);

  const mostExpensiveDay = React.useMemo(() => {
    const nonZero = dayTotals.filter((d) => d.minor > 0);
    if (nonZero.length === 0) return null;
    return nonZero.reduce((best, cur) => (cur.minor > best.minor ? cur : best));
  }, [dayTotals]);

  const shareBarItems: ShareBarItem[] = React.useMemo(() => {
    return trip.members
      .map((m) => {
        const valMinor =
          memberMetricMode === "paid"
            ? ledger.sharedPaidByMemberBaseMinor[m.id] ?? 0
            : ledger.sharedShareByMemberBaseMinor[m.id] ?? 0;
        return {
          key: m.id,
          label: m.isSelf ? `${m.name} (You)` : m.name,
          value: Math.round(
            toDisplayMajorFromBaseMinor(valMinor, baseCurrency, displayCurrency)
          ),
        };
      })
      .filter((i) => i.value > 0);
  }, [
    baseCurrency,
    displayCurrency,
    ledger.sharedPaidByMemberBaseMinor,
    ledger.sharedShareByMemberBaseMinor,
    memberMetricMode,
    trip.members,
  ]);

  const totalPendingMinor = ledger.simplifiedTransfers.reduce(
    (acc, t) => acc + t.amountMinor,
    0
  );
  const settlementDenominator = ledger.totalSettledBaseMinor + totalPendingMinor;
  const settlementPct =
    settlementDenominator > 0
      ? Math.round((ledger.totalSettledBaseMinor / settlementDenominator) * 100)
      : 100;

  const budgetConverted = Math.round(
    toDisplayMajorFromBaseMinor(ledger.tripBudgetBaseMinor, baseCurrency, displayCurrency)
  );
  const sharedPct =
    ledger.tripBudgetBaseMinor > 0
      ? Math.min(
          100,
          Math.round(
            (ledger.totalSharedSpentBaseMinor / ledger.tripBudgetBaseMinor) * 100
          )
        )
      : 0;

  const pillarRanges: PillarRange[] = [
    {
      id: "spend",
      label: cfg.symbol,
      name: "Daily spending",
      total: dayTotals.reduce((acc, d) => acc + d.value, 0),
      bars: dayTotals.map((d) => ({
        label: d.label,
        value: d.value,
        detail: `${d.title} · ${formatTripMoneyMinor(d.minor, baseCurrency, displayCurrency)}`,
      })),
    },
    {
      id: "counts",
      label: "#",
      name: "Entries",
      total: filteredExpenses.length,
      bars: trip.days.map((d) => {
        const count = filteredExpenses.filter((e) => e.dayNumber === d.dayNumber).length;
        return {
          label: `D${d.dayNumber}`,
          value: count,
          detail: `Day ${d.dayNumber} · ${count} item${count === 1 ? "" : "s"}`,
        };
      }),
    },
  ];

  return (
    <div className="flex flex-col gap-6">
      {/* Analytics Filter Controls */}
      <div className="grid grid-cols-1 gap-3 rounded-2xl border border-border bg-card p-4 sm:grid-cols-2 lg:grid-cols-4">
        <Select
          label="Category"
          size="sm"
          value={categoryFilter}
          onValueChange={setCategoryFilter}
          options={[
            { value: "all", label: "All categories" },
            ...allCategories.map((c) => ({ value: c.id, label: c.label })),
          ]}
        />
        <Select
          label="Member"
          size="sm"
          value={memberFilter}
          onValueChange={setMemberFilter}
          options={[
            { value: "all", label: "All members" },
            ...trip.members.map((m) => ({
              value: m.id,
              label: m.isSelf ? `${m.name} (You)` : m.name,
            })),
          ]}
        />
        <Select
          label="Trip day"
          size="sm"
          value={dayFilter}
          onValueChange={setDayFilter}
          options={[
            { value: "all", label: "All trip days" },
            ...trip.days.map((d) => ({
              value: String(d.dayNumber),
              label: `Day ${d.dayNumber} · ${d.title}`,
            })),
          ]}
        />
        <Select
          label="Expense type"
          size="sm"
          value={typeFilter}
          onValueChange={(v) =>
            setTypeFilter(v as "all" | "shared" | "personal" | "reimbursement")
          }
          options={[
            { value: "all", label: "All expense types" },
            { value: "shared", label: "Shared splits" },
            { value: "personal", label: "Personal only" },
            { value: "reimbursement", label: "Reimbursements" },
          ]}
        />
      </div>

      {/* Budget vs Actual, Shared vs Personal, Settlement Progress, Extremes */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-2xl border border-border bg-card p-4 flex flex-col justify-between gap-2">
          <div className="text-[11.5px] font-medium text-muted-foreground">
            Budget vs actual
          </div>
          <div className="font-heading text-[22px] font-bold tabular-nums text-foreground">
            {sharedPct}% used
          </div>
          <Progress value={sharedPct} />
          <div className="text-[11.5px] text-muted-foreground tabular-nums">
            Remaining:{" "}
            <strong
              className={
                ledger.remainingBudgetBaseMinor < 0
                  ? "text-[#C0362C]"
                  : "text-foreground"
              }
            >
              {formatTripMoneyMinor(
                ledger.remainingBudgetBaseMinor,
                baseCurrency,
                displayCurrency
              )}
            </strong>
          </div>
        </div>

        <div className="rounded-2xl border border-border bg-card p-4 flex flex-col justify-between gap-2">
          <div className="text-[11.5px] font-medium text-muted-foreground">
            Shared vs personal spend
          </div>
          <div className="font-heading text-[20px] font-bold tabular-nums text-foreground">
            {formatTripMoneyMinor(
              ledger.totalSharedSpentBaseMinor,
              baseCurrency,
              displayCurrency
            )}
          </div>
          <div className="text-[11.5px] text-muted-foreground tabular-nums">
            Shared group · Personal:{" "}
            <strong className="text-foreground">
              {formatTripMoneyMinor(
                ledger.totalPersonalSpentBaseMinor,
                baseCurrency,
                displayCurrency
              )}
            </strong>
          </div>
        </div>

        <div className="rounded-2xl border border-border bg-card p-4 flex flex-col justify-between gap-2">
          <div className="text-[11.5px] font-medium text-muted-foreground">
            Settlement progress
          </div>
          <div className="font-heading text-[22px] font-bold tabular-nums text-primary">
            {settlementPct}% settled
          </div>
          <Progress value={settlementPct} />
          <div className="text-[11.5px] text-muted-foreground tabular-nums">
            {formatTripMoneyMinor(
              ledger.totalSettledBaseMinor,
              baseCurrency,
              displayCurrency
            )}{" "}
            completed
          </div>
        </div>

        <div className="rounded-2xl border border-border bg-card p-4 flex flex-col justify-between gap-2">
          <div className="text-[11.5px] font-medium text-muted-foreground">
            Peak spend highlights
          </div>
          <div className="text-[13px] font-semibold text-foreground truncate">
            Top category:{" "}
            <span className="text-primary">
              {categoryTotals[0]?.label ?? "None yet"}
            </span>
          </div>
          <div className="text-[12px] text-muted-foreground tabular-nums">
            Most expensive day:{" "}
            <strong className="text-foreground">
              {mostExpensiveDay
                ? `Day ${mostExpensiveDay.dayNumber} (${formatTripMoneyMinor(
                    mostExpensiveDay.minor,
                    baseCurrency,
                    displayCurrency
                  )})`
                : "No daily spend yet"}
            </strong>
          </div>
        </div>
      </div>

      {/* Hairline Analytics Charts */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        <div className="lg:col-span-5">
          <DonutChart
            variant={donutMode}
            title="Category-wise spending"
            description={`Filtered expenses (${filteredExpenses.length})`}
            centerLabel={donutMode === "gauge" ? "Spent" : "Total"}
            max={donutMode === "gauge" ? Math.max(1, budgetConverted) : undefined}
            data={
              categoryTotals.length > 0
                ? categoryTotals
                : [{ id: "empty", label: "No matching expenses", value: 0 }]
            }
            format={moneyFormat}
            locales={cfg.locale}
            className="h-full !bg-card"
            action={
              <SegmentedControl
                label="Chart display"
                size="sm"
                value={donutMode}
                onValueChange={(v) => setDonutMode(v as "gauge" | "donut")}
                options={[
                  { value: "gauge", label: "Budget" },
                  { value: "donut", label: "Share" },
                ]}
              />
            }
          />
        </div>

        <div className="lg:col-span-7">
          <PillarChart
            title="Daily expenditure"
            tone="#06402B"
            accent="#E9B45C"
            ranges={pillarRanges}
            format={moneyFormat}
            locales={cfg.locale}
            className="h-full"
          />
        </div>
      </div>

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        <div className="lg:col-span-7 flex flex-col gap-2">
          <div className="flex items-center justify-between">
            <h3 className="font-heading text-[17px] font-bold">
              Member contribution vs consumption
            </h3>
            <SegmentedControl
              label="Member insight metric"
              size="sm"
              value={memberMetricMode}
              onValueChange={(v) =>
                setMemberMetricMode(v as "paid" | "consumption")
              }
              options={[
                { value: "paid", label: "Paid" },
                { value: "consumption", label: "Consumed share" },
              ]}
            />
          </div>
          <ShareBar
            title={
              memberMetricMode === "paid"
                ? "Individual contribution (Paid)"
                : "Individual consumption (Actual share)"
            }
            caption="Tap bar to expand full member ranking"
            items={
              shareBarItems.length > 0
                ? shareBarItems
                : [{ key: "none", label: "No member expenses yet", value: 1 }]
            }
            format={moneyFormat}
            locales={cfg.locale}
            className="!bg-card"
          />
        </div>

        <div className="lg:col-span-5 flex flex-col gap-2">
          <h3 className="font-heading text-[17px] font-bold">
            Your net scale
          </h3>
          <BalanceMeter
            title="Receivable vs payable"
            inflow={{
              label: "You are owed",
              value: toDisplayMajorFromBaseMinor(
                ledger.selfOwedBaseMinor,
                baseCurrency,
                displayCurrency
              ),
              color: "var(--chart-1)",
            }}
            outflow={{
              label: "You owe",
              value: toDisplayMajorFromBaseMinor(
                ledger.selfOwesBaseMinor,
                baseCurrency,
                displayCurrency
              ),
              color: "var(--chart-5)",
            }}
            format={moneyFormat}
            locales={cfg.locale}
            className="h-full !bg-card"
          />
        </div>
      </div>
    </div>
  );
}
