import * as React from "react";
import { BalanceMeter } from "@/components/balance-meter";
import { Button } from "@/components/button";
import { DonutChart } from "@/components/donut-chart";
import { PillarChart, type PillarRange } from "@/components/pillar-chart";
import { Progress } from "@/components/progress";
import { SegmentedControl } from "@/components/segmented-control";
import { Select } from "@/components/select";
import { ShareBar, type ShareBarItem } from "@/components/share-bar";
import { renderCategoryGlyph } from "@/components/planner/category-icon";
import { CURRENCIES, EXPENSE_CATEGORIES } from "@/data/constants";
import {
  mergeTripCategories,
  normalizeCategoryId,
  normalizeExpenseRecord,
  type FinancialLedgerResult,
} from "@/lib/expense-engine";
import {
  convertINR,
  formatTripMoneyMinor,
  getCurrencyFormatOptions,
  toDisplayMajorFromBaseMinor,
  toINR,
} from "@/lib/trip-math";
import { cn } from "@/lib/utils";
import type { CurrencyCode, Trip } from "@/types/trip";

export function ExpensesInsightsView({
  trip,
  ledger,
  displayCurrency,
  isOwner = false,
  onSetCategoryBudget,
}: {
  trip: Trip;
  ledger: FinancialLedgerResult;
  displayCurrency: CurrencyCode;
  isOwner?: boolean;
  onSetCategoryBudget?: (categoryId: string, budgetInr: number) => void;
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
  const [editingBudgetCat, setEditingBudgetCat] = React.useState<string>("food");
  const [editingBudgetVal, setEditingBudgetVal] = React.useState("");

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
        continue;
      }
      const id = normalizeCategoryId(exp.category);
      const sign = exp.isRefund ? -1 : 1;
      map.set(id, (map.get(id) ?? 0) + sign * (exp.baseAmountMinor ?? 0));
    }
    return Array.from(map.entries())
      .map(([id, minor]) => ({
        id,
        label: allCategories.find((c) => c.id === id)?.label ?? id,
        minor: Math.max(0, minor),
        value: Math.max(
          0,
          Math.round(toDisplayMajorFromBaseMinor(Math.max(0, minor), baseCurrency, displayCurrency))
        ),
      }))
      .filter((c) => c.value > 0)
      .sort((a, b) => b.minor - a.minor);
  }, [allCategories, baseCurrency, displayCurrency, filteredExpenses, typeFilter]);

  const dayTotals = React.useMemo(() => {
    return trip.days.map((d) => {
      const minor = filteredExpenses
        .filter((e) => e.dayNumber === d.dayNumber && (typeFilter === "personal" || !e.isPersonal))
        .reduce((acc, e) => acc + (e.isRefund ? -1 : 1) * (e.baseAmountMinor ?? 0), 0);
      const safeMinor = Math.max(0, minor);
      return {
        dayNumber: d.dayNumber,
        label: `D${d.dayNumber}`,
        title: `Day ${d.dayNumber} · ${d.title}`,
        minor: safeMinor,
        value: Math.round(toDisplayMajorFromBaseMinor(safeMinor, baseCurrency, displayCurrency)),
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
          value: Math.max(
            0,
            Math.round(toDisplayMajorFromBaseMinor(valMinor, baseCurrency, displayCurrency))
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

  const totalPendingTransferMinor = ledger.simplifiedTransfers.reduce(
    (acc, t) => acc + t.amountMinor,
    0
  );
  const settlementDenominator = ledger.totalSettledBaseMinor + totalPendingTransferMinor;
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
          Math.max(
            0,
            Math.round(
              (ledger.totalSharedSpentBaseMinor / ledger.tripBudgetBaseMinor) * 100
            )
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

  const categoryBudgetRows = React.useMemo(() => {
    const budgets = trip.categoryBudgetsINR ?? {};
    const ids = Array.from(
      new Set([
        ...Object.keys(budgets),
        ...categoryTotals.slice(0, 5).map((c) => c.id),
      ])
    );
    return ids.map((id) => {
      const cat = allCategories.find((c) => c.id === id);
      const spentMinor =
        categoryTotals.find((c) => c.id === id)?.minor ?? 0;
      const capInr = budgets[id] ?? 0;
      const capDisplay = capInr > 0 ? convertINR(capInr, displayCurrency) : 0;
      const spentDisplay = toDisplayMajorFromBaseMinor(
        spentMinor,
        baseCurrency,
        displayCurrency
      );
      const pct = capDisplay > 0 ? Math.min(100, Math.round((spentDisplay / capDisplay) * 100)) : 0;
      return {
        id,
        label: cat?.label ?? id,
        spentMinor,
        capInr,
        capDisplay,
        spentDisplay,
        pct,
        over: capDisplay > 0 && spentDisplay > capDisplay,
      };
    });
  }, [allCategories, baseCurrency, categoryTotals, displayCurrency, trip.categoryBudgetsINR]);

  return (
    <div className="flex flex-col gap-6">
      {/* Analytics Filter Controls */}
      <div className="grid grid-cols-1 gap-3 rounded-2xl border border-border bg-card p-4 sm:grid-cols-2 lg:grid-cols-4">
        <Select
          label="Category"
          size="sm"
          mobileDrawer
          value={categoryFilter}
          onValueChange={setCategoryFilter}
          options={[
            { value: "all", label: "All categories" },
            ...allCategories.map((c) => ({
              value: c.id,
              label: c.label,
              icon: (
                <span className="flex size-7 items-center justify-center rounded-lg bg-secondary text-primary">
                  {renderCategoryGlyph(c.iconKey, 15)}
                </span>
              ),
            })),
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
                  ? "money-negative"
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
            Personal:{" "}
            <strong className="text-foreground">
              {formatTripMoneyMinor(
                ledger.totalPersonalSpentBaseMinor,
                baseCurrency,
                displayCurrency
              )}
            </strong>{" "}
            · Avg {formatTripMoneyMinor(ledger.averagePerPersonBaseMinor, baseCurrency, displayCurrency)}/person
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
            Confirmed:{" "}
            <strong className="text-foreground">
              {formatTripMoneyMinor(
                ledger.totalSettledBaseMinor,
                baseCurrency,
                displayCurrency
              )}
            </strong>
            {ledger.totalPendingSettlementsBaseMinor > 0 && (
              <>
                {" "}
                · Pending:{" "}
                <strong className="text-pending">
                  {formatTripMoneyMinor(
                    ledger.totalPendingSettlementsBaseMinor,
                    baseCurrency,
                    displayCurrency
                  )}
                </strong>
              </>
            )}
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

      {/* Category Budget Caps Section */}
      <div className="rounded-2xl border border-border bg-card p-4 flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="font-heading text-[17px] font-bold">
              Category budget targets
            </h3>
            <p className="text-[12px] text-muted-foreground">
              Track individual categories against planned caps alongside trip total budget.
            </p>
          </div>
          {isOwner && onSetCategoryBudget && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                const val = Number(editingBudgetVal);
                onSetCategoryBudget(
                  editingBudgetCat,
                  Number.isFinite(val) && val > 0 ? toINR(val, displayCurrency) : 0
                );
                setEditingBudgetVal("");
              }}
              className="flex flex-wrap items-center gap-2"
            >
              <div className="w-40">
                <Select
                  label="Budget category"
                  hideLabel
                  size="sm"
                  value={editingBudgetCat}
                  onValueChange={setEditingBudgetCat}
                  options={allCategories.map((c) => ({
                    value: c.id,
                    label: c.label,
                  }))}
                />
              </div>
              <input
                type="number"
                min="0"
                placeholder={`Cap (${cfg.symbol})`}
                value={editingBudgetVal}
                onChange={(e) => setEditingBudgetVal(e.target.value)}
                className="h-8 w-28 rounded-xl border border-border bg-background px-2.5 text-[12px] tabular-nums outline-none focus:border-primary"
              />
              <Button type="submit" size="xs" variant="secondary">
                Set cap
              </Button>
            </form>
          )}
        </div>

        {categoryBudgetRows.length === 0 ? (
          <p className="text-[12.5px] text-muted-foreground">
            Log categorized expenses or set category caps above to monitor targets.
          </p>
        ) : (
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
            {categoryBudgetRows.map((row) => (
              <div
                key={row.id}
                className="rounded-xl border border-border bg-background/60 p-3 flex flex-col gap-1.5"
              >
                <div className="flex items-center justify-between text-[12.5px]">
                  <span className="font-semibold text-foreground">{row.label}</span>
                  <span
                    className={cn(
                      "tabular-nums font-medium",
                      row.over ? "money-negative" : "text-muted-foreground"
                    )}
                  >
                    {formatTripMoneyMinor(
                      row.spentMinor,
                      baseCurrency,
                      displayCurrency
                    )}
                    {row.capInr > 0 && (
                      <> / {new Intl.NumberFormat(cfg.locale, moneyFormat).format(row.capDisplay)}</>
                    )}
                  </span>
                </div>
                {row.capInr > 0 ? (
                  <Progress value={row.pct} />
                ) : (
                  <span className="text-[11px] text-muted-foreground">
                    No cap assigned
                  </span>
                )}
              </div>
            ))}
          </div>
        )}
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
            tone="var(--elevated)"
            accent="var(--primary)"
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
