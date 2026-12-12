import * as React from "react";
import {
  Archive,
  ArchiveRestore,
  BarChart3,
  CheckCircle2,
  Download,
  History,
  Printer,
  Repeat,
  Scale,
  Split,
  Trash2,
} from "lucide-react";
import { Badge } from "@/components/badge";
import { BalanceMeter } from "@/components/balance-meter";
import { Button } from "@/components/button";
import { Dialog } from "@/components/dialog";
import { EmptyState } from "@/components/empty-state";
import { FilterBar, matchFilters, type Filter, type FilterField } from "@/components/filter-bar";
import { PlusIcon } from "@/components/icons/plus";
import { WalletIcon } from "@/components/icons/wallet";
import { LiquidTabs } from "@/components/liquid-tabs";
import { NumberRoll } from "@/components/number-roll";
import { SearchInput } from "@/components/search-input";
import { SegmentedControl } from "@/components/segmented-control";
import { Select } from "@/components/select";
import { ExpenseCard } from "@/components/expenses/expense-card";
import { ExpensesBalancesView } from "@/components/expenses/expenses-balances-view";
import { ExpensesInsightsView } from "@/components/expenses/expenses-insights-view";
import { toast } from "@/components/toast-stack";
import { CURRENCIES, EXPENSE_CATEGORIES } from "@/data/constants";
import {
  computeFinancialLedger,
  mergeTripCategories,
  normalizeCategoryId,
  normalizeExpenseRecord,
} from "@/lib/expense-engine";
import {
  downloadTripExpensesCsv,
  openPrintableExpenseSummary,
} from "@/lib/expense-export";
import {
  formatExpenseDateTime,
  formatTripMoneyMinor,
  getCurrencyFormatOptions,
  toDisplayMajorFromBaseMinor,
} from "@/lib/trip-math";
import { useTrips } from "@/context/trip-context";
import { cn } from "@/lib/utils";
import type { TripExpense } from "@/types/trip";

type ExpenseSection = "overview" | "expenses" | "balances" | "insights";

export function ExpensesPage() {
  const {
    activeTrip,
    currency: displayCurrency,
    openAddExpense,
    setEditingExpense,
    setExpenseModalOpen,
    openSettleUp,
    setTripModalOpen,
    setJoinModalOpen,
    deleteExpense,
    addExpenseComment,
    recordSettlement,
    confirmSettlement,
    sendPaymentReminder,
    markMemberLeft,
    reactivateMember,
    toggleTripArchived,
    isOwner,
  } = useTrips();

  const [section, setSection] = React.useState<ExpenseSection>("overview");
  const [quickScope, setQuickScope] = React.useState<"all" | "paid" | "shared" | "personal">(
    "all"
  );
  const [searchQuery, setSearchQuery] = React.useState("");
  const [sortBy, setSortBy] = React.useState<"newest" | "oldest" | "highest" | "lowest">(
    "newest"
  );
  const [filters, setFilters] = React.useState<Filter[]>([]);
  const [simplifyDebts, setSimplifyDebts] = React.useState(true);
  const [showActivityFeed, setShowActivityFeed] = React.useState(false);
  const [activitySearch, setActivitySearch] = React.useState("");
  const [deleteTarget, setDeleteTarget] = React.useState<TripExpense | null>(null);

  const cfg = CURRENCIES[displayCurrency];
  const moneyFormat = React.useMemo(
    () => getCurrencyFormatOptions(displayCurrency, true),
    [displayCurrency]
  );

  const ledger = React.useMemo(
    () => (activeTrip ? computeFinancialLedger(activeTrip) : null),
    [activeTrip]
  );

  const allCategories = React.useMemo(
    () =>
      mergeTripCategories(EXPENSE_CATEGORIES, activeTrip?.customCategories),
    [activeTrip?.customCategories]
  );

  const filterFields: FilterField<TripExpense>[] = React.useMemo(
    () => [
      {
        id: "category",
        label: "Category",
        type: "option",
        options: allCategories.map((c) => ({ value: c.id, label: c.label })),
      },
      {
        id: "paidById",
        label: "Paid by",
        type: "option",
        options: (activeTrip?.members ?? []).map((m) => ({
          value: m.id,
          label: m.isSelf ? `${m.name} (You)` : m.name,
        })),
      },
      {
        id: "title",
        label: "Description",
        type: "text",
      },
    ],
    [activeTrip?.members, allCategories]
  );

  if (!activeTrip || !ledger) {
    return (
      <div className="flex flex-col gap-6">
        <div>
          <h1 className="font-heading text-[30px] font-bold tracking-[-0.02em]">
            Expenses
          </h1>
          <p className="mt-1 text-[13.5px] text-muted-foreground">
            Create or join a trip to track shared costs, itemize bills, and settle balances.
          </p>
        </div>
        <EmptyState
          scene="inbox"
          title="No active trip selected"
          description="Start a new trip or join one using a 6-character invite code."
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

  const baseCurrency = ledger.baseCurrency;
  const selfId = ledger.selfId;

  const normalizedExpenses = activeTrip.expenses.map((e) => ({
    ...normalizeExpenseRecord(e, baseCurrency),
    category: normalizeCategoryId(e.category),
  }));

  const scopedExpenses = (() => {
    let baseList = normalizedExpenses;
    if (quickScope === "paid") {
      baseList = baseList.filter((e) =>
        (e.payers ?? []).some((p) => p.memberId === selfId)
      );
    } else if (quickScope === "shared") {
      baseList = baseList.filter(
        (e) =>
          !e.isPersonal &&
          !(e.payers ?? []).every((p) => p.memberId === selfId) &&
          e.splitWithIds.includes(selfId)
      );
    } else if (quickScope === "personal") {
      baseList = baseList.filter((e) => e.isPersonal);
    }

    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase();
      baseList = baseList.filter(
        (e) =>
          e.title.toLowerCase().includes(q) ||
          e.subCategory.toLowerCase().includes(q) ||
          (e.location && e.location.toLowerCase().includes(q)) ||
          (e.notes && e.notes.toLowerCase().includes(q))
      );
    }

    const afterBar = matchFilters(baseList, filters, filterFields);
    return [...afterBar].sort((a, b) => {
      if (sortBy === "highest") {
        return (b.baseAmountMinor ?? 0) - (a.baseAmountMinor ?? 0);
      }
      if (sortBy === "lowest") {
        return (a.baseAmountMinor ?? 0) - (b.baseAmountMinor ?? 0);
      }
      const aTime = new Date(a.expenseAt ?? a.createdAt ?? 0).getTime();
      const bTime = new Date(b.expenseAt ?? b.createdAt ?? 0).getTime();
      return sortBy === "oldest" ? aTime - bTime : bTime - aTime;
    });
  })();

  const groupExpensesByDate = (list: TripExpense[]) => {
    const groups: { key: string; label: string; items: TripExpense[] }[] = [];
    const byKey = new Map<string, { key: string; label: string; items: TripExpense[] }>();
    for (const exp of list) {
      const { dateGroupKey, dateGroupLabel } = formatExpenseDateTime(
        exp.expenseAt ?? exp.createdAt,
        exp.dateLabel
      );
      let g = byKey.get(dateGroupKey);
      if (!g) {
        g = { key: dateGroupKey, label: dateGroupLabel, items: [] };
        byKey.set(dateGroupKey, g);
        groups.push(g);
      }
      g.items.push(exp);
    }
    return groups;
  };

  const recentGroups = groupExpensesByDate(normalizedExpenses.slice(0, 6));
  const fullGroups = groupExpensesByDate(scopedExpenses);

  const filteredLogs = (activeTrip.activityLogs ?? []).filter((log) => {
    if (!activitySearch.trim()) return true;
    const q = activitySearch.toLowerCase();
    return (
      log.summary.toLowerCase().includes(q) ||
      log.actorName.toLowerCase().includes(q) ||
      log.action.toLowerCase().includes(q)
    );
  });

  const handlePrintPdf = () => {
    try {
      openPrintableExpenseSummary(activeTrip);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not open print preview");
    }
  };

  const handleEditExpense = (exp: TripExpense) => {
    setEditingExpense(exp);
    setExpenseModalOpen(true);
  };

  const handleSlideSettle = (fromId: string, toId: string, amountMinor: number) => {
    recordSettlement({
      fromMemberId: fromId,
      toMemberId: toId,
      amountMinor,
      currency: baseCurrency,
      exchangeRate: 1,
      baseAmountMinor: amountMinor,
      method: "upi",
      settledAt: new Date().toISOString(),
      notes: "Settled via slide",
      confirmImmediately: true,
      idempotencyKey: `slide-${fromId}-${toId}-${Date.now()}`,
    });
  };

  const selfNetDisplayMajor = toDisplayMajorFromBaseMinor(
    Math.abs(ledger.selfNetBaseMinor),
    baseCurrency,
    displayCurrency
  );
  const selfOwedDisplayMajor = toDisplayMajorFromBaseMinor(
    ledger.selfOwedBaseMinor,
    baseCurrency,
    displayCurrency
  );
  const selfOwesDisplayMajor = toDisplayMajorFromBaseMinor(
    ledger.selfOwesBaseMinor,
    baseCurrency,
    displayCurrency
  );

  const summaryKpis = [
    {
      label: "Total trip expenses",
      value: formatTripMoneyMinor(
        ledger.totalSharedSpentBaseMinor,
        baseCurrency,
        displayCurrency
      ),
      sub:
        ledger.totalPersonalSpentBaseMinor > 0
          ? `+ ${formatTripMoneyMinor(
              ledger.totalPersonalSpentBaseMinor,
              baseCurrency,
              displayCurrency
            )} personal`
          : `${activeTrip.expenses.length} logged`,
    },
    {
      label: "Paid by you",
      value: formatTripMoneyMinor(
        ledger.selfPaidBaseMinor,
        baseCurrency,
        displayCurrency
      ),
      sub: "Your upfront payments",
    },
    {
      label: "Your actual share",
      value: formatTripMoneyMinor(
        ledger.selfShareBaseMinor,
        baseCurrency,
        displayCurrency
      ),
      sub: "Your group consumption",
    },
    {
      label: "You owe",
      value: formatTripMoneyMinor(
        ledger.selfOwesBaseMinor,
        baseCurrency,
        displayCurrency
      ),
      sub: "Outstanding payable",
      tone: ledger.selfOwesBaseMinor > 0 ? ("red" as const) : undefined,
    },
    {
      label: "You are owed",
      value: formatTripMoneyMinor(
        ledger.selfOwedBaseMinor,
        baseCurrency,
        displayCurrency
      ),
      sub: "Receivable from crew",
      tone: ledger.selfOwedBaseMinor > 0 ? ("green" as const) : undefined,
    },
    {
      label: "Net balance",
      value: formatTripMoneyMinor(
        ledger.selfNetBaseMinor,
        baseCurrency,
        displayCurrency,
        { signed: true }
      ),
      sub:
        ledger.selfNetBaseMinor > 0
          ? "Net receivable"
          : ledger.selfNetBaseMinor < 0
            ? "Net payable"
            : "Settled up",
      tone:
        ledger.selfNetBaseMinor > 0
          ? ("green" as const)
          : ledger.selfNetBaseMinor < 0
            ? ("red" as const)
            : undefined,
    },
    {
      label: "Total settled",
      value: formatTripMoneyMinor(
        ledger.totalSettledBaseMinor,
        baseCurrency,
        displayCurrency
      ),
      sub: "Confirmed repayments",
    },
    {
      label: "Trip budget",
      value: formatTripMoneyMinor(
        ledger.tripBudgetBaseMinor,
        baseCurrency,
        displayCurrency
      ),
      sub: `Base currency ${baseCurrency}`,
    },
    {
      label: "Remaining budget",
      value: formatTripMoneyMinor(
        ledger.remainingBudgetBaseMinor,
        baseCurrency,
        displayCurrency
      ),
      sub: ledger.remainingBudgetBaseMinor < 0 ? "Over budget" : "Available cap",
      tone: ledger.remainingBudgetBaseMinor < 0 ? ("red" as const) : undefined,
    },
    {
      label: "Avg per person",
      value: formatTripMoneyMinor(
        ledger.averagePerPersonBaseMinor,
        baseCurrency,
        displayCurrency
      ),
      sub: `${activeTrip.members.filter((m) => m.status !== "left").length} active members`,
    },
    {
      label: "Avg daily spend",
      value: formatTripMoneyMinor(
        ledger.averagePerDayBaseMinor,
        baseCurrency,
        displayCurrency
      ),
      sub: `${activeTrip.days.length}-day trip`,
    },
  ];

  return (
    <div className="flex flex-col gap-6">
      {/* Header + Primary Add Expense Action + Export/Archive Controls */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="font-heading text-[30px] font-bold tracking-[-0.02em]">
              Expenses
            </h1>
            {activeTrip.archived && (
              <Badge tone="neutral" size="sm">
                Completed · Archived
              </Badge>
            )}
          </div>
          <p className="mt-1 text-[13.5px] text-muted-foreground">
            {activeTrip.name} · {activeTrip.members.length}{" "}
            {activeTrip.members.length === 1 ? "member" : "members"} · Code{" "}
            <strong className="font-semibold text-foreground">{activeTrip.joinCode}</strong>
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            icon={<Download size={14} />}
            onClick={() => {
              downloadTripExpensesCsv(activeTrip);
              toast.success("Downloaded CSV expense report");
            }}
          >
            CSV
          </Button>
          <Button
            variant="outline"
            size="sm"
            icon={<Printer size={14} />}
            onClick={handlePrintPdf}
          >
            Print / PDF
          </Button>
          {isOwner(activeTrip) && (
            <Button
              variant="outline"
              size="sm"
              icon={
                activeTrip.archived ? (
                  <ArchiveRestore size={14} />
                ) : (
                  <Archive size={14} />
                )
              }
              onClick={() => toggleTripArchived(activeTrip.id, !activeTrip.archived)}
            >
              {activeTrip.archived ? "Reopen" : "Finish trip"}
            </Button>
          )}
          <Button
            variant="primary"
            size="md"
            icon={<PlusIcon size={15} />}
            onClick={() => openAddExpense()}
          >
            Add expense
          </Button>
        </div>
      </div>

      {/* Section Navigation: Overview / Expenses / Balances / Insights */}
      <div className="overflow-x-auto pb-1">
        <LiquidTabs
          label="Expense sections"
          size="md"
          value={section}
          onValueChange={(v) => setSection(v as ExpenseSection)}
          tabs={[
            { value: "overview", label: "Overview" },
            { value: "expenses", label: `Expenses (${activeTrip.expenses.length})` },
            {
              value: "balances",
              label:
                ledger.simplifiedTransfers.length > 0
                  ? `Balances (${ledger.simplifiedTransfers.length})`
                  : "Balances",
            },
            { value: "insights", label: "Insights" },
          ]}
        />
      </div>

      {section === "overview" && (
        <div className="trekko-page-enter flex flex-col gap-6">
          {/* Trip Archive / Completion Settlement Banner */}
          {activeTrip.archived && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-primary/25 bg-secondary/45 px-5 py-4">
              <div className="flex items-center gap-3">
                <CheckCircle2 size={20} className="text-primary shrink-0" />
                <div>
                  <div className="font-heading text-[16px] font-bold text-foreground">
                    Trip completed · Final financial summary
                  </div>
                  <div className="text-[12.5px] text-muted-foreground">
                    Total shared spend:{" "}
                    <strong>
                      {formatTripMoneyMinor(
                        ledger.totalSharedSpentBaseMinor,
                        baseCurrency,
                        displayCurrency
                      )}
                    </strong>{" "}
                    ·{" "}
                    {ledger.simplifiedTransfers.length === 0
                      ? "All crew balances are settled."
                      : `${ledger.simplifiedTransfers.length} final settlement recommendation(s) remaining.`}
                  </div>
                </div>
              </div>
              {ledger.simplifiedTransfers.length > 0 && (
                <Button size="sm" variant="primary" onClick={() => setSection("balances")}>
                  Review final settlements
                </Button>
              )}
            </div>
          )}

          {/* Hero Balance Card + BalanceMeter */}
          <section className="grid grid-cols-1 gap-5 lg:grid-cols-12 lg:items-stretch">
            <div className="flex flex-col justify-between rounded-[22px] bg-[#06402B] p-6 text-white shadow-[0_14px_38px_rgba(6,64,43,0.18)] lg:col-span-5">
              <div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-semibold tracking-[0.06em] text-white/75 uppercase">
                    YOUR NET POSITION · {activeTrip.name}
                  </span>
                  <WalletIcon size={16} className="text-white/80" />
                </div>

                <div className="mt-3 font-heading text-[30px] sm:text-[34px] font-bold tracking-[-0.02em] tabular-nums">
                  {ledger.selfNetBaseMinor > 0 ? (
                    <span className="text-[#8CE8BE]">
                      You are owed{" "}
                      <NumberRoll
                        value={selfNetDisplayMajor}
                        format={moneyFormat}
                        locales={cfg.locale}
                      />
                    </span>
                  ) : ledger.selfNetBaseMinor < 0 ? (
                    <span className="text-[#FFB4AC]">
                      You owe{" "}
                      <NumberRoll
                        value={selfNetDisplayMajor}
                        format={moneyFormat}
                        locales={cfg.locale}
                      />
                    </span>
                  ) : (
                    "All settled up"
                  )}
                </div>
              </div>

              <div className="mt-6 flex flex-wrap items-center justify-between gap-2 border-t border-white/15 pt-4 text-[12px] text-white/85 tabular-nums">
                <span>
                  Owe{" "}
                  {formatTripMoneyMinor(
                    ledger.selfOwesBaseMinor,
                    baseCurrency,
                    displayCurrency
                  )}
                </span>
                <span>
                  Owed{" "}
                  {formatTripMoneyMinor(
                    ledger.selfOwedBaseMinor,
                    baseCurrency,
                    displayCurrency
                  )}
                </span>
                <span>
                  Paid{" "}
                  {formatTripMoneyMinor(
                    ledger.selfPaidBaseMinor,
                    baseCurrency,
                    displayCurrency
                  )}
                </span>
              </div>
            </div>

            <div className="lg:col-span-7">
              <BalanceMeter
                title="Group net balance scale"
                inflow={{
                  label: "You are owed",
                  value: selfOwedDisplayMajor,
                  color: "var(--chart-1)",
                }}
                outflow={{
                  label: "You owe",
                  value: selfOwesDisplayMajor,
                  color: "var(--chart-5)",
                }}
                format={moneyFormat}
                locales={cfg.locale}
                className="h-full !bg-card"
              />
            </div>
          </section>

          {/* Quick Actions Bar (All 6 requested actions) */}
          <section className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-6">
            {[
              {
                label: "Add Expense",
                icon: <PlusIcon size={16} />,
                onClick: () => openAddExpense({ splitMethod: "equal" }),
              },
              {
                label: "Split Expense",
                icon: <Split size={16} />,
                onClick: () => openAddExpense({ splitMethod: "percent" }),
              },
              {
                label: "Settle Up",
                icon: <CheckCircle2 size={16} />,
                onClick: () => openSettleUp({}),
              },
              {
                label: "View Balances",
                icon: <Scale size={16} />,
                onClick: () => setSection("balances"),
              },
              {
                label: "Request Reimburse",
                icon: <Repeat size={16} />,
                onClick: () => openAddExpense({ splitMethod: "reimbursement" }),
              },
              {
                label: "View Analytics",
                icon: <BarChart3 size={16} />,
                onClick: () => setSection("insights"),
              },
            ].map((act) => (
              <button
                key={act.label}
                type="button"
                onClick={act.onClick}
                className="group flex flex-col items-center justify-center gap-2 rounded-2xl border border-border bg-card px-2 py-3 text-center transition-all hover:border-primary/40 hover:bg-secondary/35 active:scale-[0.98] cursor-pointer"
              >
                <span className="grid size-8 place-items-center rounded-xl bg-secondary text-primary transition-colors group-hover:bg-primary group-hover:text-primary-foreground">
                  {act.icon}
                </span>
                <span className="text-[12px] font-semibold text-foreground">
                  {act.label}
                </span>
              </button>
            ))}
          </section>

          {/* 11 Financial Summary Cards */}
          <section className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-6">
            {summaryKpis.map((kpi) => (
              <div
                key={kpi.label}
                className="flex flex-col justify-between gap-1 rounded-2xl border border-border bg-card px-3.5 py-3"
              >
                <span className="text-[11px] font-medium text-muted-foreground">
                  {kpi.label}
                </span>
                <span
                  className={cn(
                    "font-heading text-[18px] font-bold tracking-[-0.02em] tabular-nums",
                    kpi.tone === "green"
                      ? "text-[#16794F]"
                      : kpi.tone === "red"
                        ? "text-[#C0362C]"
                        : "text-foreground"
                  )}
                >
                  {kpi.value}
                </span>
                <span className="text-[10.5px] text-muted-foreground truncate">
                  {kpi.sub}
                </span>
              </div>
            ))}
          </section>

          {/* Recent Expenses Grouped by Date */}
          <section className="flex flex-col gap-3">
            <div className="flex items-center justify-between">
              <h2 className="font-heading text-[20px] font-bold tracking-[-0.02em]">
                Recent activity
              </h2>
              <Button
                variant="link"
                size="sm"
                onClick={() => setSection("expenses")}
              >
                All expenses ({activeTrip.expenses.length})
              </Button>
            </div>

            {recentGroups.length === 0 ? (
              <EmptyState
                scene="inbox"
                title="No expenses logged yet"
                description="Log hotel stays, meals, flights, or itemized bills to split with your crew."
                action={{
                  label: "Add first expense",
                  onAction: () => openAddExpense(),
                }}
                className="!bg-card rounded-[22px] border border-border"
              />
            ) : (
              <div className="flex flex-col gap-4">
                {recentGroups.map((group) => (
                  <div key={group.key} className="flex flex-col gap-2">
                    <div className="px-1 text-[11px] font-semibold uppercase tracking-[0.06em] text-muted-foreground">
                      {group.label}
                    </div>
                    {group.items.map((exp) => (
                      <ExpenseCard
                        key={exp.id}
                        expense={exp}
                        trip={activeTrip}
                        displayCurrency={displayCurrency}
                        selfId={selfId}
                        reimbursementProgress={
                          ledger.reimbursementProgressByExpenseId[exp.id]
                        }
                        onEdit={handleEditExpense}
                        onRequestDelete={setDeleteTarget}
                        onAddComment={addExpenseComment}
                        onRecordReimbursement={(reimb) =>
                          openSettleUp({
                            fromMemberId: reimb.splitWithIds[0],
                            toMemberId: reimb.paidById,
                            amountMinor:
                              (ledger.reimbursementProgressByExpenseId[reimb.id]
                                ?.totalMinor ?? 0) -
                              (ledger.reimbursementProgressByExpenseId[reimb.id]
                                ?.reimbursedMinor ?? 0),
                            reimbursementExpenseId: reimb.id,
                          })
                        }
                      />
                    ))}
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      )}

      {section === "expenses" && (
        <div className="trekko-page-enter flex flex-col gap-5">
          {/* Search + Scope + Sort + Audit Toggle */}
          <div className="flex flex-col gap-3 rounded-2xl border border-border bg-card p-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="min-w-[220px] flex-1">
                <SearchInput
                  placeholder="Search title, place, or notes…"
                  value={searchQuery}
                  onValueChange={setSearchQuery}
                />
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <div className="w-36">
                  <Select
                    label="Sort expenses"
                    hideLabel
                    size="sm"
                    value={sortBy}
                    onValueChange={(v) =>
                      setSortBy(v as "newest" | "oldest" | "highest" | "lowest")
                    }
                    options={[
                      { value: "newest", label: "Newest first" },
                      { value: "oldest", label: "Oldest first" },
                      { value: "highest", label: "Highest amount" },
                      { value: "lowest", label: "Lowest amount" },
                    ]}
                  />
                </div>
                <Button
                  type="button"
                  size="sm"
                  variant={showActivityFeed ? "primary" : "outline"}
                  icon={<History size={14} />}
                  onClick={() => setShowActivityFeed((s) => !s)}
                >
                  {showActivityFeed
                    ? "Show ledger"
                    : `Audit feed (${activeTrip.activityLogs?.length ?? 0})`}
                </Button>
              </div>
            </div>

            {!showActivityFeed && (
              <>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <SegmentedControl
                    label="Expense scope"
                    size="sm"
                    value={quickScope}
                    onValueChange={(v) =>
                      setQuickScope(v as "all" | "paid" | "shared" | "personal")
                    }
                    options={[
                      { value: "all", label: "All" },
                      { value: "paid", label: "You paid" },
                      { value: "shared", label: "Shared" },
                      { value: "personal", label: "Personal" },
                    ]}
                  />
                </div>

                {activeTrip.expenses.length > 0 && (
                  <FilterBar
                    fields={filterFields}
                    value={filters}
                    onValueChange={setFilters}
                    count={scopedExpenses.length}
                    total={activeTrip.expenses.length}
                    noun={["expense", "expenses"]}
                  />
                )}
              </>
            )}
          </div>

          {showActivityFeed ? (
            <div className="flex flex-col gap-3 rounded-2xl border border-border bg-card p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="font-heading text-[18px] font-bold">
                    Financial Audit History
                  </h2>
                  <p className="text-[12px] text-muted-foreground">
                    Tracks additions, edits, deletions, split updates, reimbursements, and settlements.
                  </p>
                </div>
                <div className="w-56">
                  <SearchInput
                    size="sm"
                    placeholder="Filter audit log…"
                    value={activitySearch}
                    onValueChange={setActivitySearch}
                  />
                </div>
              </div>

              {filteredLogs.length === 0 ? (
                <p className="py-6 text-center text-[13px] text-muted-foreground">
                  No financial activity logged yet.
                </p>
              ) : (
                <div className="divide-y divide-border">
                  {filteredLogs.map((log) => (
                    <div
                      key={log.id}
                      className="flex items-center justify-between gap-3 py-2.5 text-[12.5px]"
                    >
                      <div className="min-w-0">
                        <span className="font-semibold text-foreground">
                          {log.actorName}
                        </span>{" "}
                        <span className="text-muted-foreground">{log.summary}</span>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <Badge tone="neutral" size="sm">
                          {log.action.replace(/_/g, " ")}
                        </Badge>
                        <span className="text-[11px] text-muted-foreground tabular-nums">
                          {new Date(log.createdAt).toLocaleString()}
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          ) : fullGroups.length === 0 ? (
            <EmptyState
              scene={activeTrip.expenses.length === 0 ? "inbox" : "search"}
              title={
                activeTrip.expenses.length === 0
                  ? "No expenses logged yet"
                  : "No matching expenses"
              }
              description="Try clearing filters or log a new expense with any of the 8 split methods."
              action={{
                label: "Add expense",
                onAction: () => openAddExpense(),
              }}
              className="!bg-card rounded-[22px] border border-border"
            />
          ) : (
            <div className="flex flex-col gap-5">
              {fullGroups.map((group) => (
                <div key={group.key} className="flex flex-col gap-2.5">
                  <div className="px-1 text-[11px] font-semibold uppercase tracking-[0.06em] text-muted-foreground">
                    {group.label}
                  </div>
                  {group.items.map((exp) => (
                    <ExpenseCard
                      key={exp.id}
                      expense={exp}
                      trip={activeTrip}
                      displayCurrency={displayCurrency}
                      selfId={selfId}
                      reimbursementProgress={
                        ledger.reimbursementProgressByExpenseId[exp.id]
                      }
                      onEdit={handleEditExpense}
                      onRequestDelete={setDeleteTarget}
                      onAddComment={addExpenseComment}
                      onRecordReimbursement={(reimb) =>
                        openSettleUp({
                          fromMemberId: reimb.splitWithIds[0],
                          toMemberId: reimb.paidById,
                          amountMinor:
                            (ledger.reimbursementProgressByExpenseId[reimb.id]
                              ?.totalMinor ?? 0) -
                            (ledger.reimbursementProgressByExpenseId[reimb.id]
                              ?.reimbursedMinor ?? 0),
                          reimbursementExpenseId: reimb.id,
                        })
                      }
                    />
                  ))}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {section === "balances" && (
        <div className="trekko-page-enter">
          <ExpensesBalancesView
            trip={activeTrip}
            ledger={ledger}
            displayCurrency={displayCurrency}
            simplifyDebts={simplifyDebts}
            onToggleSimplify={setSimplifyDebts}
            onOpenSettle={(opts) => openSettleUp(opts)}
            onSlideSettle={handleSlideSettle}
            onConfirmSettlement={confirmSettlement}
            onSendReminder={sendPaymentReminder}
            onMarkMemberLeft={markMemberLeft}
            onReactivateMember={reactivateMember}
            isOwner={isOwner(activeTrip)}
          />
        </div>
      )}

      {section === "insights" && (
        <div className="trekko-page-enter">
          <ExpensesInsightsView
            trip={activeTrip}
            ledger={ledger}
            displayCurrency={displayCurrency}
          />
        </div>
      )}

      {/* Delete Expense Confirmation Dialog */}
      <Dialog
        open={Boolean(deleteTarget)}
        onOpenChange={(open) => {
          if (!open) setDeleteTarget(null);
        }}
        title={deleteTarget ? `Delete “${deleteTarget.title}”?` : "Delete expense"}
        description="Deleting removes this expense from the trip ledger and automatically recalculates all member balances."
        size="sm"
      >
        {({ close }) => (
          <div className="flex flex-col gap-4">
            {deleteTarget && (
              <div className="rounded-xl border border-border bg-muted/40 px-3 py-2.5 text-[12.5px] text-muted-foreground">
                Day {deleteTarget.dayNumber} ·{" "}
                <strong className="text-foreground">
                  {formatTripMoneyMinor(
                    deleteTarget.baseAmountMinor ?? 0,
                    baseCurrency,
                    displayCurrency
                  )}
                </strong>
              </div>
            )}
            <div className="flex justify-end gap-2">
              <Button type="button" variant="ghost" onClick={close}>
                Cancel
              </Button>
              <Button
                type="button"
                variant="destructive"
                icon={<Trash2 size={14} />}
                onClick={() => {
                  if (deleteTarget) {
                    deleteExpense(deleteTarget.id);
                  }
                  setDeleteTarget(null);
                  close();
                }}
              >
                Delete expense
              </Button>
            </div>
          </div>
        )}
      </Dialog>
    </div>
  );
}
