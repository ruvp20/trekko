import * as React from "react";
import {
  AlertTriangle,
  Archive,
  ArchiveRestore,
  BarChart3,
  CheckCircle2,
  Download,
  History,
  MapPin,
  Printer,
  RefreshCw,
  Repeat,
  Scale,
  Settings2,
  Split,
  Trash2,
  Wallet,
} from "lucide-react";
import { Avatar } from "@/components/avatar";
import { Badge } from "@/components/badge";
import { BalanceMeter } from "@/components/balance-meter";
import { Button } from "@/components/button";
import { Dialog } from "@/components/dialog";
import { DropdownMenu, type MenuEntry } from "@/components/dropdown-menu";
import { EmptyState } from "@/components/empty-state";
import { FilterBar, matchFilters, type Filter, type FilterField } from "@/components/filter-bar";
import { PlusIcon } from "@/components/icons/plus";
import { LiquidTabs } from "@/components/liquid-tabs";
import { NumberRoll } from "@/components/number-roll";
import { PillSelect } from "@/components/pill-select";
import { Progress } from "@/components/progress";
import { SearchInput } from "@/components/search-input";
import { Select } from "@/components/select";
import { ExpenseCard } from "@/components/expenses/expense-card";
import { ExpensesBalancesView } from "@/components/expenses/expenses-balances-view";
import { ExpensesInsightsView } from "@/components/expenses/expenses-insights-view";
import { toast } from "@/components/toast-stack";
import { CURRENCIES, EXPENSE_CATEGORIES } from "@/data/constants";
import {
  computeFinancialLedger,
  getSelfExpenseDeltaMinor,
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
  getActiveTripMembers,
  getCurrencyFormatOptions,
  toDisplayMajorFromBaseMinor,
} from "@/lib/trip-math";
import { useTrips } from "@/context/trip-context";
import { cn } from "@/lib/utils";
import type { TripExpense } from "@/types/trip";

type ExpenseSection = "overview" | "expenses" | "balances" | "insights";

export function ExpensesPage() {
  const {
    trips,
    activeTrip,
    setActiveTripId,
    setActiveTab,
    authSession,
    isOnline,
    pendingSyncCount,
    isSyncingQueue,
    failedSyncOps,
    retrySyncOp,
    discardSyncOp,
    sessionNeedsReauth,
    setLoginModalOpen,
    currency: displayCurrency,
    openAddExpense,
    setEditingExpense,
    setExpenseModalOpen,
    openSettleUp,
    setTripModalOpen,
    setJoinModalOpen,
    deleteExpense,
    duplicateExpense,
    recordRefundExpense,
    addExpenseComment,
    editExpenseComment,
    deleteExpenseComment,
    openExpenseDispute,
    resolveExpenseDispute,
    hydrateExpenseReceipt,
    hydrateSettlementProof,
    recordSettlement,
    confirmSettlement,
    rejectSettlement,
    cancelSettlement,
    reverseSettlement,
    sendPaymentReminder,
    markMemberLeft,
    reactivateMember,
    toggleTripArchived,
    setSimplifyDebtsPref,
    setCategoryBudget,
    isOwner,
  } = useTrips();

  const [section, setSection] = React.useState<ExpenseSection>(() => {
    if (typeof window === "undefined") return "overview";
    try {
      const saved = window.sessionStorage.getItem("trekko-exp-section");
      if (saved === "overview" || saved === "expenses" || saved === "balances" || saved === "insights") {
        return saved;
      }
    } catch {
      // Ignore storage error
    }
    return "overview";
  });

  const SECTION_ORDER: ExpenseSection[] = ["overview", "expenses", "balances", "insights"];
  const [sectionDir, setSectionDir] = React.useState<"fwd" | "back">("fwd");

  const handleChangeSection = (next: ExpenseSection) => {
    setSectionDir(
      SECTION_ORDER.indexOf(next) >= SECTION_ORDER.indexOf(section) ? "fwd" : "back"
    );
    setSection(next);
    try {
      window.sessionStorage.setItem("trekko-exp-section", next);
    } catch {
      // Ignore storage error
    }
  };
  const sectionTransitionClass =
    sectionDir === "fwd" ? "trekko-page-enter" : "trekko-page-enter-back";

  const [quickScope, setQuickScope] = React.useState<
    "all" | "paid" | "owed" | "shared" | "personal" | "reimbursement" | "settlements" | "receipts"
  >("all");
  const [searchQuery, setSearchQuery] = React.useState("");
  const [sortBy, setSortBy] = React.useState<"newest" | "oldest" | "highest" | "lowest">(
    "newest"
  );
  const [filters, setFilters] = React.useState<Filter[]>([]);
  const [memberFilterShortcut, setMemberFilterShortcut] = React.useState<string>("all");
  const [feedLimit, setFeedLimit] = React.useState(50);
  const [showActivityFeed, setShowActivityFeed] = React.useState(false);
  const [activitySearch, setActivitySearch] = React.useState("");
  const [activityActionFilter, setActivityActionFilter] = React.useState("all");
  const [activityMemberFilter, setActivityMemberFilter] = React.useState("all");
  const [activityDateFilter, setActivityDateFilter] = React.useState("all");
  const [activityLimit, setActivityLimit] = React.useState(50);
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
    () => mergeTripCategories(EXPENSE_CATEGORIES, activeTrip?.customCategories),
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
        get: (row) => (row.payers && row.payers.length > 0 ? row.payers.map((p) => p.memberId) : [row.paidById]),
      },
      {
        id: "splitWithIds",
        label: "Participant",
        type: "option",
        options: (activeTrip?.members ?? []).map((m) => ({
          value: m.id,
          label: m.isSelf ? `${m.name} (You)` : m.name,
        })),
        get: (row) => row.splitWithIds,
      },
      {
        id: "dayNumber",
        label: "Trip day",
        type: "option",
        options: (activeTrip?.days ?? []).map((d) => ({
          value: String(d.dayNumber),
          label: `Day ${d.dayNumber} · ${d.title}`,
        })),
        get: (row) => String(row.dayNumber),
      },
      {
        id: "expenseAt",
        label: "Date",
        type: "date",
        get: (row) => row.expenseAt ?? row.createdAt ?? null,
      },
      {
        id: "splitMethod",
        label: "Split method",
        type: "option",
        options: [
          { value: "equal", label: "Equal" },
          { value: "exact", label: "Exact" },
          { value: "percent", label: "Percentage" },
          { value: "shares", label: "Shares" },
          { value: "adjustment", label: "Adjustment" },
          { value: "reimbursement", label: "Reimbursement" },
          { value: "itemized", label: "Itemized" },
          { value: "personal", label: "Personal" },
        ],
      },
      {
        id: "originalCurrency",
        label: "Currency",
        type: "option",
        options: Object.values(CURRENCIES).map((c) => ({
          value: c.code,
          label: `${c.code} (${c.symbol})`,
        })),
      },
      {
        id: "title",
        label: "Description",
        type: "text",
      },
    ],
    [activeTrip?.days, activeTrip?.members, allCategories]
  );

  const memberNameMap = React.useMemo(
    () => new Map((activeTrip?.members ?? []).map((m) => [m.id, m.name])),
    [activeTrip?.members]
  );

  const filteredSettlements = React.useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return [...(activeTrip?.settlements ?? [])]
      .filter((s) => {
        if (memberFilterShortcut !== "all") {
          if (s.fromMemberId !== memberFilterShortcut && s.toMemberId !== memberFilterShortcut) {
            return false;
          }
        }
        if (!q) return true;
        const fromName = memberNameMap.get(s.fromMemberId) ?? "";
        const toName = memberNameMap.get(s.toMemberId) ?? "";
        return (
          fromName.toLowerCase().includes(q) ||
          toName.toLowerCase().includes(q) ||
          s.method.toLowerCase().includes(q) ||
          (s.notes && s.notes.toLowerCase().includes(q)) ||
          (s.referenceId && s.referenceId.toLowerCase().includes(q))
        );
      })
      .sort((a, b) => new Date(b.settledAt).getTime() - new Date(a.settledAt).getTime());
  }, [activeTrip?.settlements, memberFilterShortcut, memberNameMap, searchQuery]);

  const activityDates = React.useMemo(() => {
    const set = new Set<string>();
    for (const log of activeTrip?.activityLogs ?? []) {
      const iso = log.createdAt.slice(0, 10);
      if (iso) set.add(iso);
    }
    return Array.from(set).sort().reverse();
  }, [activeTrip?.activityLogs]);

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
  const simplifyDebts = activeTrip.simplifyDebts ?? true;

  const stopTitleMap = new Map(
    activeTrip.days.flatMap((d) => d.stops.map((s) => [s.id, s.title]))
  );

  const normalizedExpenses = activeTrip.expenses.map((e) => ({
    ...normalizeExpenseRecord(e, baseCurrency),
    category: normalizeCategoryId(e.category),
  }));

  const scopedExpenses = (() => {
    let baseList = normalizedExpenses;

    if (memberFilterShortcut !== "all") {
      baseList = baseList.filter(
        (e) =>
          (e.payers ?? []).some((p) => p.memberId === memberFilterShortcut) ||
          e.splitWithIds.includes(memberFilterShortcut)
      );
    }

    if (quickScope === "paid") {
      baseList = baseList.filter((e) =>
        (e.payers ?? []).some((p) => p.memberId === selfId)
      );
    } else if (quickScope === "owed") {
      baseList = baseList.filter(
        (e) => !e.isPersonal && getSelfExpenseDeltaMinor(e, selfId, baseCurrency).netMinor < 0
      );
    } else if (quickScope === "shared") {
      baseList = baseList.filter((e) => !e.isPersonal && !e.isReimbursement);
    } else if (quickScope === "personal") {
      baseList = baseList.filter((e) => e.isPersonal);
    } else if (quickScope === "reimbursement") {
      baseList = baseList.filter((e) => e.isReimbursement);
    } else if (quickScope === "receipts") {
      baseList = baseList.filter((e) => Boolean(e.receipt));
    }

    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase();
      baseList = baseList.filter((e) => {
        const stopName = e.linkedStopId ? stopTitleMap.get(e.linkedStopId) ?? "" : "";
        const catName =
          allCategories.find((c) => c.id === e.category)?.label ?? e.category;
        const peopleMatch = [
          ...(e.payers ?? []).map((p) => memberNameMap.get(p.memberId) ?? ""),
          ...e.splitWithIds.map((id) => memberNameMap.get(id) ?? ""),
        ].some((n) => n.toLowerCase().includes(q));

        return (
          e.title.toLowerCase().includes(q) ||
          e.subCategory.toLowerCase().includes(q) ||
          catName.toLowerCase().includes(q) ||
          stopName.toLowerCase().includes(q) ||
          (e.receipt?.extractedMerchant &&
            e.receipt.extractedMerchant.toLowerCase().includes(q)) ||
          (e.location && e.location.toLowerCase().includes(q)) ||
          (e.notes && e.notes.toLowerCase().includes(q)) ||
          peopleMatch
        );
      });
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

  const groupExpensesByMonthAndDate = (list: TripExpense[]) => {
    const months: {
      monthKey: string;
      monthLabel: string;
      days: { key: string; label: string; items: TripExpense[] }[];
    }[] = [];
    const monthByKey = new Map<string, (typeof months)[number]>();

    for (const exp of list) {
      const iso = exp.expenseAt ?? exp.createdAt;
      const d = iso ? new Date(iso) : null;
      const valid = d && !Number.isNaN(d.getTime());
      const monthKey = valid
        ? `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`
        : "recent";
      const monthLabel = valid
        ? d.toLocaleDateString("en-US", { month: "long", year: "numeric" }).toUpperCase()
        : "RECENT";

      let mGroup = monthByKey.get(monthKey);
      if (!mGroup) {
        mGroup = { monthKey, monthLabel, days: [] };
        monthByKey.set(monthKey, mGroup);
        months.push(mGroup);
      }

      const { dateGroupKey, dateGroupLabel } = formatExpenseDateTime(iso, exp.dateLabel);
      let dGroup = mGroup.days.find((g) => g.key === dateGroupKey);
      if (!dGroup) {
        dGroup = { key: dateGroupKey, label: dateGroupLabel, items: [] };
        mGroup.days.push(dGroup);
      }
      dGroup.items.push(exp);
    }
    return months;
  };

  const visibleScopedExpenses = scopedExpenses.slice(0, feedLimit);
  const recentMonthGroups = groupExpensesByMonthAndDate(normalizedExpenses.slice(0, 6));
  const fullMonthGroups = groupExpensesByMonthAndDate(visibleScopedExpenses);

  const filteredLogs = (activeTrip.activityLogs ?? []).filter((log) => {
    if (activityActionFilter !== "all" && !log.action.startsWith(activityActionFilter)) {
      return false;
    }
    if (activityMemberFilter !== "all" && log.actorId !== activityMemberFilter) {
      return false;
    }
    if (activityDateFilter !== "all" && !log.createdAt.startsWith(activityDateFilter)) {
      return false;
    }
    if (!activitySearch.trim()) return true;
    const q = activitySearch.toLowerCase();
    return (
      log.summary.toLowerCase().includes(q) ||
      log.actorName.toLowerCase().includes(q) ||
      log.action.toLowerCase().includes(q)
    );
  });

  const visibleLogs = filteredLogs.slice(0, activityLimit);

  const handlePrintPdf = () => {
    try {
      openPrintableExpenseSummary(activeTrip);
    } catch (err) {
        toast.error(err instanceof Error ? err.message : "Could not open print preview");
      }
    };

  const ownerCanManage = isOwner(activeTrip);
  const headerSettingsItems: MenuEntry[] = [
    {
      type: "checkbox",
      id: "simplify",
      label: "Simplify group debts",
      checked: simplifyDebts,
      disabled: !ownerCanManage,
      onCheckedChange: (checked) => setSimplifyDebtsPref(checked),
    },
    { type: "separator" },
    {
      type: "item",
      id: "budgets",
      label: "Category budgets & insights",
      onSelect: () => {
        setShowActivityFeed(false);
        handleChangeSection("insights");
      },
    },
    {
      type: "item",
      id: "csv",
      label: "Download CSV report",
      icon: <Download size={13} />,
      onSelect: () => {
        downloadTripExpensesCsv(activeTrip);
        toast.success("Downloaded CSV expense report");
      },
    },
    {
      type: "item",
      id: "pdf",
      label: "Print / Save PDF report",
      icon: <Printer size={13} />,
      onSelect: handlePrintPdf,
    },
    ...(ownerCanManage
      ? [
          { type: "separator" } as MenuEntry,
          {
            type: "item",
            id: "archive",
            label: activeTrip.archived ? "Reopen completed trip" : "Archive / Finish trip",
            icon: activeTrip.archived ? <ArchiveRestore size={13} /> : <Archive size={13} />,
            onSelect: () => toggleTripArchived(activeTrip.id, !activeTrip.archived),
          } as MenuEntry,
        ]
      : []),
  ];

  const handleEditExpense = (exp: TripExpense) => {
    setEditingExpense(exp);
    setExpenseModalOpen(true);
  };

  const handleSlideSettle = (
    fromId: string,
    toId: string,
    amountMinor: number,
    canAutoConfirm: boolean
  ) => {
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
      confirmImmediately: canAutoConfirm,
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
      label: "Total shared spend",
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
      sub: "Your upfront contributions",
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
      label: "Confirmed settled",
      value: formatTripMoneyMinor(
        ledger.totalSettledBaseMinor,
        baseCurrency,
        displayCurrency
      ),
      sub:
        ledger.totalPendingSettlementsBaseMinor > 0
          ? `${formatTripMoneyMinor(
              ledger.totalPendingSettlementsBaseMinor,
              baseCurrency,
              displayCurrency
            )} pending`
          : "All repayments cleared",
    },
    {
      label: "Remaining budget",
      value: formatTripMoneyMinor(
        ledger.remainingBudgetBaseMinor,
        baseCurrency,
        displayCurrency
      ),
      sub: ledger.remainingBudgetBaseMinor < 0 ? "Over budget" : `Cap ${formatTripMoneyMinor(ledger.tripBudgetBaseMinor, baseCurrency, displayCurrency)}`,
      tone: ledger.remainingBudgetBaseMinor < 0 ? ("red" as const) : undefined,
    },
    {
      label: "Avg / person",
      value: formatTripMoneyMinor(
        ledger.averagePerPersonBaseMinor,
        baseCurrency,
        displayCurrency
      ),
      sub: `~${formatTripMoneyMinor(ledger.averagePerDayBaseMinor, baseCurrency, displayCurrency)}/day`,
    },
  ];

  const budgetUsedPct =
    ledger.tripBudgetBaseMinor > 0
      ? Math.min(
          100,
          Math.max(
            0,
            Math.round((ledger.totalSharedSpentBaseMinor / ledger.tripBudgetBaseMinor) * 100)
          )
        )
      : 0;

  const isMultiColumnSection = section === "overview" || section === "expenses";

  return (
    <div className="flex flex-col gap-5">
      {/* Sync / Session / Offline Conflict Banners */}
      {(sessionNeedsReauth || failedSyncOps.length > 0 || !isOnline || pendingSyncCount > 0) && (
        <div className="flex flex-col gap-2">
          {sessionNeedsReauth && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-amber-500/40 bg-amber-50/85 px-4 py-2.5 text-[12.5px]">
              <span className="font-medium text-amber-900">
                Session token expired — sign in to resume syncing with Cloudflare D1.
              </span>
              <Button size="xs" variant="primary" onClick={() => setLoginModalOpen(true)}>
                Sign in again
              </Button>
            </div>
          )}

          {failedSyncOps.map((op) => (
            <div
              key={op.opId}
              className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-destructive/35 bg-destructive/5 px-4 py-2.5 text-[12px]"
            >
              <div className="flex items-center gap-2 min-w-0">
                <AlertTriangle size={14} className="text-destructive shrink-0" />
                <span className="truncate font-medium text-foreground">
                  {op.label || op.type}: {op.lastError || "Sync rejected or conflicted"}
                </span>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <Button
                  type="button"
                  size="xs"
                  variant="outline"
                  icon={<RefreshCw size={11} />}
                  onClick={() => retrySyncOp(op.opId)}
                >
                  Retry
                </Button>
                <Button
                  type="button"
                  size="xs"
                  variant="ghost"
                  onClick={() => discardSyncOp(op.opId)}
                >
                  Dismiss
                </Button>
              </div>
            </div>
          ))}

          {(!isOnline || isSyncingQueue || pendingSyncCount > 0) && (
            <div className="flex items-center justify-between rounded-xl border border-border bg-secondary/45 px-3.5 py-2 text-[11.5px] text-primary font-medium">
              <span>
                {!isOnline
                  ? `Offline mode — ${pendingSyncCount} financial update(s) saved locally and queued FIFO`
                  : isSyncingQueue
                    ? `Syncing ${pendingSyncCount} offline update(s) in order…`
                    : `${pendingSyncCount} offline change(s) pending cloud sync`}
              </span>
            </div>
          )}
        </div>
      )}

      {/* Splitwise-Inspired Compact Group Expense Header */}
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-[22px] border border-border bg-card p-4 sm:p-5">
        <div className="flex items-center gap-3.5 min-w-0">
          {activeTrip.heroImage ? (
            <img
              src={activeTrip.heroImage}
              alt={activeTrip.name}
              className="size-12 sm:size-14 rounded-2xl object-cover border border-border shrink-0"
            />
          ) : (
            <div className="grid size-12 sm:size-14 place-items-center rounded-2xl bg-[#06402B] text-white shrink-0">
              <MapPin size={20} />
            </div>
          )}

          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              {trips.length > 1 ? (
                <PillSelect
                  label="Switch expense group"
                  size="sm"
                  value={activeTrip.id}
                  onValueChange={setActiveTripId}
                  options={trips.map((t) => ({
                    value: t.id,
                    label: t.name,
                    description: `${t.destination} · ${t.joinCode}`,
                  }))}
                />
              ) : (
                <h1 className="font-heading text-[22px] sm:text-[26px] font-bold tracking-[-0.02em] truncate">
                  {activeTrip.name}
                </h1>
              )}
              {activeTrip.archived && (
                <Badge tone="neutral" size="sm">
                  Archived
                </Badge>
              )}
            </div>

            <div className="mt-1.5 flex flex-wrap items-center gap-2.5 text-[12px] text-muted-foreground">
              {(() => {
                const activeMembers = getActiveTripMembers(activeTrip);
                return (
                  <>
                    <div className="flex -space-x-1.5">
                      {activeMembers.slice(0, 5).map((m) => (
                        <Avatar
                          key={m.id}
                          name={m.name}
                          size="xs"
                          className="ring-2 ring-card"
                        />
                      ))}
                    </div>
                    <span>
                      {activeMembers.length} active{" "}
                      {activeMembers.length === 1 ? "member" : "members"} · Code{" "}
                      <strong className="font-semibold text-foreground">{activeTrip.joinCode}</strong>
                    </span>
                  </>
                );
              })()}
              <span
                className={cn(
                  "font-semibold tabular-nums",
                  ledger.selfNetBaseMinor > 0
                    ? "text-[#16794F]"
                    : ledger.selfNetBaseMinor < 0
                      ? "text-[#C0362C]"
                      : "text-foreground"
                )}
              >
                ·{" "}
                {ledger.selfNetBaseMinor > 0
                  ? `You are owed ${formatTripMoneyMinor(
                      ledger.selfNetBaseMinor,
                      baseCurrency,
                      displayCurrency
                    )}`
                  : ledger.selfNetBaseMinor < 0
                    ? `You owe ${formatTripMoneyMinor(
                        Math.abs(ledger.selfNetBaseMinor),
                        baseCurrency,
                        displayCurrency
                      )}`
                    : "Settled up"}
              </span>
              {(ledger.selfOwedBaseMinor > 0 || ledger.selfOwesBaseMinor > 0) && (
                <span className="text-[11px] tabular-nums">
                  (Recv{" "}
                  <strong className="text-[#16794F]">
                    {formatTripMoneyMinor(ledger.selfOwedBaseMinor, baseCurrency, displayCurrency)}
                  </strong>
                  {" · Owe "}
                  <strong className="text-[#C0362C]">
                    {formatTripMoneyMinor(ledger.selfOwesBaseMinor, baseCurrency, displayCurrency)}
                  </strong>
                  )
                </span>
              )}
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <DropdownMenu
            label="Expense settings"
            align="end"
            items={headerSettingsItems}
            trigger={
              <Button
                variant="outline"
                size="sm"
                icon={<Settings2 size={14} />}
                aria-label="Expense settings"
              >
                <span className="hidden sm:inline">Settings</span>
              </Button>
            }
          />
          <Button
            variant="outline"
            size="sm"
            icon={<Download size={14} />}
            className="hidden md:inline-flex"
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
            className="hidden md:inline-flex"
            onClick={handlePrintPdf}
          >
            PDF
          </Button>
          {isOwner(activeTrip) && (
            <Button
              variant="outline"
              size="sm"
              className="hidden lg:inline-flex"
              icon={
                activeTrip.archived ? (
                  <ArchiveRestore size={14} />
                ) : (
                  <Archive size={14} />
                )
              }
              onClick={() => toggleTripArchived(activeTrip.id, !activeTrip.archived)}
            >
              {activeTrip.archived ? "Reopen" : "Finish"}
            </Button>
          )}
          <Button
            variant="outline"
            size="md"
            icon={<Scale size={14} />}
            onClick={() => openSettleUp({})}
          >
            Settle up
          </Button>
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

      {/* Primary Section Tabs (visible cleanly across mobile/tablet and wide desktop) */}
      <div className="flex flex-wrap items-center justify-between gap-2 overflow-x-auto pb-1">
        <LiquidTabs
          label="Expense sections"
          size="md"
          value={section}
          onValueChange={(v) => {
            setShowActivityFeed(false);
            handleChangeSection(v as ExpenseSection);
          }}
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

        <Button
          type="button"
          size="sm"
          variant={showActivityFeed ? "primary" : "outline"}
          icon={<History size={14} />}
          onClick={() => {
            handleChangeSection("expenses");
            setShowActivityFeed((s) => !s);
          }}
        >
          {showActivityFeed
            ? "Back to feed"
            : `Activity (${activeTrip.activityLogs?.length ?? 0})`}
        </Button>
      </div>

      {/* Desktop Multi-Column Workspace */}
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-12 items-start">
        {/* Left Navigation & Crew Shortcuts Rail (Desktop) */}
        <aside className="hidden xl:flex xl:col-span-3 flex-col gap-4 sticky top-20">
          {trips.length > 1 && (
            <div className="rounded-2xl border border-border bg-card p-3.5 flex flex-col gap-1.5">
              <div className="px-1 text-[10.5px] font-bold uppercase tracking-[0.06em] text-muted-foreground">
                Trip expense groups
              </div>
              {trips.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setActiveTripId(t.id)}
                  className={cn(
                    "flex items-center justify-between gap-2 rounded-xl px-2.5 py-2 text-left text-[12.5px] font-medium transition-colors cursor-pointer",
                    t.id === activeTrip.id
                      ? "bg-secondary text-primary font-semibold"
                      : "text-foreground hover:bg-muted/50"
                  )}
                >
                  <span className="truncate">{t.name}</span>
                  <span className="text-[11px] text-muted-foreground tabular-nums">
                    {t.expenses.length}
                  </span>
                </button>
              ))}
            </div>
          )}

          <div className="rounded-2xl border border-border bg-card p-3.5 flex flex-col gap-1.5">
            <div className="px-1 text-[10.5px] font-bold uppercase tracking-[0.06em] text-muted-foreground">
              Filter by member
            </div>
            <button
              type="button"
              onClick={() => {
                setMemberFilterShortcut("all");
                handleChangeSection("expenses");
              }}
              className={cn(
                "flex items-center justify-between rounded-xl px-2.5 py-1.5 text-[12.5px] cursor-pointer",
                memberFilterShortcut === "all"
                  ? "bg-secondary text-primary font-semibold"
                  : "text-muted-foreground hover:bg-muted/50"
              )}
            >
              <span>Everyone in {activeTrip.name}</span>
              <span>{activeTrip.expenses.length}</span>
            </button>
            {activeTrip.members.map((m) => {
              const net = ledger.netByMemberBaseMinor[m.id] ?? 0;
              const active = memberFilterShortcut === m.id;
              return (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => {
                    setMemberFilterShortcut(active ? "all" : m.id);
                    setShowActivityFeed(false);
                    handleChangeSection("expenses");
                  }}
                  className={cn(
                    "flex items-center justify-between gap-2 rounded-xl px-2.5 py-1.5 text-left text-[12.5px] transition-colors cursor-pointer",
                    active ? "bg-secondary text-primary font-semibold" : "hover:bg-muted/50"
                  )}
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <Avatar name={m.name} size="xs" />
                    <span className="truncate text-foreground">
                      {m.id === selfId ? `${m.name} (You)` : m.name}
                    </span>
                  </div>
                  <span
                    className={cn(
                      "text-[11px] font-semibold tabular-nums shrink-0",
                      net > 0 ? "text-[#16794F]" : net < 0 ? "text-[#C0362C]" : "text-muted-foreground"
                    )}
                  >
                    {net === 0
                      ? "0"
                      : formatTripMoneyMinor(net, baseCurrency, displayCurrency, {
                          signed: true,
                        })}
                  </span>
                </button>
              );
            })}
          </div>
        </aside>

        {/* Main Center Content */}
        <div
          className={cn(
            "min-w-0 flex flex-col gap-5",
            isMultiColumnSection ? "xl:col-span-6" : "xl:col-span-9"
          )}
        >
          {section === "overview" && (
            <div className={`${sectionTransitionClass} flex flex-col gap-5`}>
              {activeTrip.archived && (
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-primary/25 bg-secondary/45 px-5 py-4">
                  <div className="flex items-center gap-3">
                    <CheckCircle2 size={20} className="text-primary shrink-0" />
                    <div>
                      <div className="font-heading text-[16px] font-bold text-foreground">
                        Trip completed · Final financial summary
                      </div>
                      <div className="text-[12.5px] text-muted-foreground">
                        Shared spend:{" "}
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
                          : `${ledger.simplifiedTransfers.length} settlement transfer(s) remaining.`}
                      </div>
                    </div>
                  </div>
                  {ledger.simplifiedTransfers.length > 0 && (
                    <Button size="sm" variant="primary" onClick={() => handleChangeSection("balances")}>
                      Review final settlements
                    </Button>
                  )}
                </div>
              )}

              {/* Hero Balance Card */}
              <div className="flex flex-col justify-between rounded-[22px] bg-[#06402B] p-5 sm:p-6 text-white shadow-[0_14px_38px_rgba(6,64,43,0.16)]">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-semibold tracking-[0.06em] text-white/75 uppercase">
                    YOUR NET BALANCE · {activeTrip.name}
                  </span>
                  <Wallet size={16} className="text-white/80" />
                </div>

                <div className="mt-2.5 font-heading text-[28px] sm:text-[34px] font-bold tracking-[-0.02em] tabular-nums">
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

                <div className="mt-5 flex flex-wrap items-center justify-between gap-2 border-t border-white/15 pt-3.5 text-[12px] text-white/85 tabular-nums">
                  <span>
                    You owe{" "}
                    {formatTripMoneyMinor(
                      ledger.selfOwesBaseMinor,
                      baseCurrency,
                      displayCurrency
                    )}
                  </span>
                  <span>
                    Owed to you{" "}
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

              {/* 6 Quick Actions */}
              <div className="grid grid-cols-3 gap-2 sm:grid-cols-6">
                {[
                  {
                    label: "Add Expense",
                    icon: <PlusIcon size={15} />,
                    onClick: () => openAddExpense({ splitMethod: "equal" }),
                  },
                  {
                    label: "Split Bill",
                    icon: <Split size={15} />,
                    onClick: () => openAddExpense({ splitMethod: "itemized" }),
                  },
                  {
                    label: "Settle Up",
                    icon: <CheckCircle2 size={15} />,
                    onClick: () => openSettleUp({}),
                  },
                  {
                    label: "Balances",
                    icon: <Scale size={15} />,
                    onClick: () => handleChangeSection("balances"),
                  },
                  {
                    label: "Reimburse",
                    icon: <Repeat size={15} />,
                    onClick: () => openAddExpense({ splitMethod: "reimbursement" }),
                  },
                  {
                    label: "Analytics",
                    icon: <BarChart3 size={15} />,
                    onClick: () => handleChangeSection("insights"),
                  },
                ].map((act) => (
                  <button
                    key={act.label}
                    type="button"
                    onClick={act.onClick}
                    className="trekko-card-hover group flex flex-col items-center justify-center gap-1.5 rounded-2xl border border-border bg-card px-2 py-2.5 text-center hover:border-primary/40 hover:bg-secondary/35 cursor-pointer"
                  >
                    <span className="grid size-8 place-items-center rounded-xl bg-secondary text-primary transition-colors group-hover:bg-primary group-hover:text-primary-foreground">
                      {act.icon}
                    </span>
                    <span className="text-[11px] font-semibold text-foreground truncate max-w-full">
                      {act.label}
                    </span>
                  </button>
                ))}
              </div>

              {/* Compact 6-card KPI summary */}
              <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
                {summaryKpis.map((kpi) => (
                  <div
                    key={kpi.label}
                    className="flex flex-col justify-between gap-0.5 rounded-2xl border border-border bg-card px-3.5 py-2.5"
                  >
                    <span className="text-[11px] font-medium text-muted-foreground">
                      {kpi.label}
                    </span>
                    <span
                      className={cn(
                        "font-heading text-[17px] font-bold tracking-[-0.02em] tabular-nums",
                        kpi.tone === "red" ? "text-[#C0362C]" : "text-foreground"
                      )}
                    >
                      {kpi.value}
                    </span>
                    <span className="text-[10.5px] text-muted-foreground truncate">
                      {kpi.sub}
                    </span>
                  </div>
                ))}
              </div>

              {/* Recent Chronological Splitwise Feed */}
              <div className="flex flex-col gap-3">
                <div className="flex items-center justify-between">
                  <h2 className="font-heading text-[20px] font-bold tracking-[-0.02em]">
                    Recent expenses
                  </h2>
                  <Button
                    variant="link"
                    size="sm"
                    onClick={() => handleChangeSection("expenses")}
                  >
                    All expenses ({activeTrip.expenses.length})
                  </Button>
                </div>

                {recentMonthGroups.length === 0 ? (
                  <EmptyState
                    scene="inbox"
                    title="No expenses logged yet"
                    description="Tap Add expense above to log shared stays, meals, flights, or itemized bills."
                    action={{
                      label: "Add first expense",
                      onAction: () => openAddExpense(),
                    }}
                    className="!bg-card rounded-[22px] border border-border"
                  />
                ) : (
                  <div className="flex flex-col gap-4">
                    {recentMonthGroups.map((month) => (
                      <div key={month.monthKey} className="flex flex-col gap-3">
                        <div className="px-1 text-[10.5px] font-bold tracking-[0.08em] text-muted-foreground">
                          {month.monthLabel}
                        </div>
                        {month.days.map((dayGroup) => (
                          <div key={dayGroup.key} className="flex flex-col gap-2">
                            {dayGroup.items.map((exp) => (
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
                                onDuplicate={duplicateExpense}
                                onRefund={recordRefundExpense}
                                onRequestDelete={setDeleteTarget}
                                onAddComment={addExpenseComment}
                                onEditComment={editExpenseComment}
                                onDeleteComment={deleteExpenseComment}
                                onOpenDispute={openExpenseDispute}
                                onResolveDispute={resolveExpenseDispute}
                                onHydrateReceipt={hydrateExpenseReceipt}
                                onNavigateToItinerary={(dayNum) => {
                                  try {
                                    window.sessionStorage.setItem("trekko-plan-day", String(dayNum));
                                  } catch {
                                    // Ignore storage errors
                                  }
                                  setActiveTab("plan");
                                }}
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
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {section === "expenses" && (
            <div className={`${sectionTransitionClass} flex flex-col gap-4`}>
              <div className="flex flex-col gap-3 rounded-2xl border border-border bg-card p-4">
                <div className="flex flex-wrap items-center justify-between gap-2.5">
                  <div className="min-w-[200px] flex-1">
                    <SearchInput
                      placeholder="Search title, category, member, location, or notes…"
                      value={searchQuery}
                      onValueChange={setSearchQuery}
                    />
                  </div>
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
                </div>

                {!showActivityFeed && (
                  <>
                    <div className="flex flex-wrap items-center gap-1.5">
                      {(
                        [
                          ["all", "All"],
                          ["paid", "You paid"],
                          ["owed", "You owe"],
                          ["shared", "Shared"],
                          ["personal", "Personal"],
                          ["reimbursement", "Reimbursements"],
                          ["settlements", "Settlements"],
                          ["receipts", "Receipts"],
                        ] as const
                      ).map(([id, label]) => (
                        <button
                          key={id}
                          type="button"
                          onClick={() => {
                            setQuickScope(id);
                            setFeedLimit(50);
                          }}
                          className={cn(
                            "rounded-full px-2.5 py-1 text-[11.5px] font-medium transition-colors cursor-pointer",
                            quickScope === id
                              ? "bg-primary text-primary-foreground"
                              : "bg-muted/60 text-muted-foreground hover:bg-secondary hover:text-foreground"
                          )}
                        >
                          {label}
                        </button>
                      ))}
                      {memberFilterShortcut !== "all" && (
                        <button
                          type="button"
                          onClick={() => setMemberFilterShortcut("all")}
                          className="rounded-full border border-primary/40 bg-secondary px-2.5 py-1 text-[11.5px] font-semibold text-primary cursor-pointer"
                        >
                          Member: {memberNameMap.get(memberFilterShortcut) ?? "Selected"} ×
                        </button>
                      )}
                    </div>

                    {activeTrip.expenses.length > 0 && quickScope !== "settlements" && (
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
                        Financial Activity History
                      </h2>
                      <p className="text-[12px] text-muted-foreground">
                        Complete trail of expenses, split edits, disputes, and settlements.
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <Select
                        label="Member filter"
                        hideLabel
                        size="sm"
                        value={activityMemberFilter}
                        onValueChange={(v) => {
                          setActivityMemberFilter(v);
                          setActivityLimit(50);
                        }}
                        options={[
                          { value: "all", label: "All members" },
                          ...activeTrip.members.map((m) => ({
                            value: m.id,
                            label: m.isSelf ? `${m.name} (You)` : m.name,
                          })),
                        ]}
                      />
                      {activityDates.length > 0 && (
                        <Select
                          label="Date filter"
                          hideLabel
                          size="sm"
                          value={activityDateFilter}
                          onValueChange={(v) => {
                            setActivityDateFilter(v);
                            setActivityLimit(50);
                          }}
                          options={[
                            { value: "all", label: "All dates" },
                            ...activityDates.map((d) => ({ value: d, label: d })),
                          ]}
                        />
                      )}
                      <Select
                        label="Filter action"
                        hideLabel
                        size="sm"
                        value={activityActionFilter}
                        onValueChange={(v) => {
                          setActivityActionFilter(v);
                          setActivityLimit(50);
                        }}
                        options={[
                          { value: "all", label: "All activity" },
                          { value: "expense", label: "Expenses" },
                          { value: "settlement", label: "Settlements" },
                          { value: "reimbursement", label: "Reimbursements" },
                          { value: "member", label: "Membership" },
                        ]}
                      />
                      <div className="w-40">
                        <SearchInput
                          size="sm"
                          placeholder="Search log…"
                          value={activitySearch}
                          onValueChange={setActivitySearch}
                        />
                      </div>
                    </div>
                  </div>

                  {filteredLogs.length === 0 ? (
                    <p className="py-6 text-center text-[13px] text-muted-foreground">
                      No matching financial activity logged yet.
                    </p>
                  ) : (
                    <>
                      <div className="divide-y divide-border">
                        {visibleLogs.map((log) => (
                          <div
                            key={log.id}
                            className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-[12.5px]"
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
                      {filteredLogs.length > visibleLogs.length && (
                        <div className="flex justify-center pt-1">
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            onClick={() => setActivityLimit((n) => n + 50)}
                          >
                            Load more history ({filteredLogs.length - visibleLogs.length} remaining)
                          </Button>
                        </div>
                      )}
                    </>
                  )}
                </div>
              ) : quickScope === "settlements" ? (
                filteredSettlements.length === 0 ? (
                  <EmptyState
                    scene="inbox"
                    title="No settlements recorded"
                    description="Settlement repayments will appear here once recorded."
                    action={{
                      label: "Record settlement",
                      onAction: () => openSettleUp({}),
                    }}
                    className="!bg-card rounded-[22px] border border-border"
                  />
                ) : (
                  <div className="flex flex-col gap-2">
                    {filteredSettlements.map((st) => {
                      const fromName = memberNameMap.get(st.fromMemberId) ?? "Member";
                      const toName = memberNameMap.get(st.toMemberId) ?? "Member";
                      const tone =
                        st.status === "confirmed"
                          ? "success"
                          : st.status === "rejected" || st.status === "reversed"
                            ? "danger"
                            : "warning";
                      return (
                        <div
                          key={st.id}
                          className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-border bg-card px-4 py-3"
                        >
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="text-[14px] font-semibold text-foreground">
                                {fromName} → {toName}
                              </span>
                              <Badge tone={tone} size="sm">
                                {st.status.replace(/_/g, " ")}
                              </Badge>
                              <Badge tone="neutral" size="sm">
                                {st.method.toUpperCase()}
                              </Badge>
                            </div>
                            <div className="mt-0.5 text-[11.5px] text-muted-foreground">
                              {new Date(st.settledAt).toLocaleString()}
                              {st.referenceId ? ` · Ref: ${st.referenceId}` : ""}
                              {st.notes ? ` · ${st.notes}` : ""}
                            </div>
                          </div>
                          <div className="flex items-center gap-2">
                            <span className="text-[14px] font-bold text-foreground tabular-nums">
                              {formatTripMoneyMinor(
                                st.baseAmountMinor,
                                baseCurrency,
                                displayCurrency
                              )}
                            </span>
                            <Button
                              type="button"
                              size="xs"
                              variant="outline"
                              onClick={() => handleChangeSection("balances")}
                            >
                              Manage
                            </Button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )
              ) : fullMonthGroups.length === 0 ? (
                <EmptyState
                  scene={activeTrip.expenses.length === 0 ? "inbox" : "search"}
                  title={
                    activeTrip.expenses.length === 0
                      ? "No expenses logged yet"
                      : "No matching expenses"
                  }
                  description="Try clearing filters or log a new expense."
                  action={{
                    label: "Add expense",
                    onAction: () => openAddExpense(),
                  }}
                  className="!bg-card rounded-[22px] border border-border"
                />
              ) : (
                <div className="flex flex-col gap-5">
                  {fullMonthGroups.map((month) => (
                    <div key={month.monthKey} className="flex flex-col gap-3">
                      <div className="px-1 text-[11px] font-bold tracking-[0.08em] text-muted-foreground">
                        {month.monthLabel}
                      </div>
                      {month.days.map((dayGroup) => (
                        <div key={dayGroup.key} className="flex flex-col gap-2">
                          {dayGroup.items.map((exp) => (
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
                              onDuplicate={duplicateExpense}
                              onRefund={recordRefundExpense}
                              onRequestDelete={setDeleteTarget}
                              onAddComment={addExpenseComment}
                              onEditComment={editExpenseComment}
                              onDeleteComment={deleteExpenseComment}
                              onOpenDispute={openExpenseDispute}
                              onResolveDispute={resolveExpenseDispute}
                              onHydrateReceipt={hydrateExpenseReceipt}
                              onNavigateToItinerary={() => setActiveTab("plan")}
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
                  ))}
                  {scopedExpenses.length > visibleScopedExpenses.length && (
                    <div className="flex justify-center pt-2">
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => setFeedLimit((n) => n + 50)}
                      >
                        Show more expenses ({scopedExpenses.length - visibleScopedExpenses.length} more)
                      </Button>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {section === "balances" && (
            <div className={sectionTransitionClass}>
              <ExpensesBalancesView
                trip={activeTrip}
                ledger={ledger}
                displayCurrency={displayCurrency}
                simplifyDebts={simplifyDebts}
                onToggleSimplify={setSimplifyDebtsPref}
                onOpenSettle={(opts) => openSettleUp(opts)}
                onSlideSettle={handleSlideSettle}
                onConfirmSettlement={confirmSettlement}
                onRejectSettlement={rejectSettlement}
                onCancelSettlement={cancelSettlement}
                onReverseSettlement={reverseSettlement}
                onHydrateProof={hydrateSettlementProof}
                onSendReminder={sendPaymentReminder}
                onMarkMemberLeft={markMemberLeft}
                onReactivateMember={reactivateMember}
                isOwner={isOwner(activeTrip)}
                isCloudAccount={authSession?.mode === "account"}
              />
            </div>
          )}

          {section === "insights" && (
            <div className={sectionTransitionClass}>
              <ExpensesInsightsView
                trip={activeTrip}
                ledger={ledger}
                displayCurrency={displayCurrency}
                isOwner={isOwner(activeTrip)}
                onSetCategoryBudget={setCategoryBudget}
              />
            </div>
          )}
        </div>

        {/* Right Contextual Panel: Live Group Balances & Budget (Desktop Overview/Expenses) */}
        {isMultiColumnSection && (
          <aside className="hidden xl:flex xl:col-span-3 flex-col gap-4 sticky top-20">
            <div className="rounded-2xl border border-border bg-card p-4 flex flex-col gap-3">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-bold uppercase tracking-[0.06em] text-muted-foreground">
                  Group balances
                </span>
                <button
                  type="button"
                  onClick={() => handleChangeSection("balances")}
                  className="text-[11px] font-semibold text-primary hover:underline cursor-pointer"
                >
                  View details
                </button>
              </div>

              <div className="flex flex-col gap-2.5">
                {activeTrip.members.map((m) => {
                  const netMinor = ledger.netByMemberBaseMinor[m.id] ?? 0;
                  return (
                    <div
                      key={m.id}
                      className="flex items-center justify-between gap-2 text-[12px]"
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <Avatar name={m.name} size="sm" />
                        <div className="min-w-0">
                          <div className="truncate font-semibold text-foreground">
                            {m.id === selfId ? `${m.name} (You)` : m.name}
                          </div>
                          <div
                            className={cn(
                              "text-[11px] font-semibold tabular-nums",
                              netMinor > 0
                                ? "text-[#16794F]"
                                : netMinor < 0
                                  ? "text-[#C0362C]"
                                  : "text-muted-foreground"
                            )}
                          >
                            {netMinor > 0
                              ? `gets back ${formatTripMoneyMinor(netMinor, baseCurrency, displayCurrency)}`
                              : netMinor < 0
                                ? `owes ${formatTripMoneyMinor(Math.abs(netMinor), baseCurrency, displayCurrency)}`
                                : "settled up"}
                          </div>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>

              {ledger.simplifiedTransfers.length > 0 && (
                <div className="border-t border-border pt-3 flex flex-col gap-2">
                  <div className="text-[10.5px] font-bold uppercase tracking-[0.06em] text-muted-foreground">
                    Next settlements
                  </div>
                  {ledger.simplifiedTransfers.slice(0, 3).map((tr) => (
                    <button
                      key={tr.key}
                      type="button"
                      onClick={() =>
                        openSettleUp({
                          fromMemberId: tr.from.id,
                          toMemberId: tr.to.id,
                          amountMinor: tr.amountMinor,
                        })
                      }
                      className="flex items-center justify-between rounded-xl border border-border bg-background/70 px-2.5 py-2 text-left text-[11.5px] hover:border-primary/40 transition-colors cursor-pointer"
                    >
                      <span className="truncate font-medium">
                        {tr.from.name.split(" ")[0]} → {tr.to.name.split(" ")[0]}
                      </span>
                      <span className="font-bold text-primary tabular-nums">
                        {formatTripMoneyMinor(tr.amountMinor, baseCurrency, displayCurrency)}
                      </span>
                    </button>
                  ))}
                  {scopedExpenses.length > visibleScopedExpenses.length && (
                    <div className="flex justify-center pt-2">
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => setFeedLimit((n) => n + 50)}
                      >
                        Show more expenses ({scopedExpenses.length - visibleScopedExpenses.length} more)
                      </Button>
                    </div>
                  )}
                </div>
              )}
            </div>

            <BalanceMeter
              title="Your balance scale"
              inflow={{
                label: "Receivable",
                value: selfOwedDisplayMajor,
                color: "var(--chart-1)",
              }}
              outflow={{
                label: "Payable",
                value: selfOwesDisplayMajor,
                color: "var(--chart-5)",
              }}
              format={moneyFormat}
              locales={cfg.locale}
              className="!bg-card"
            />

            <div className="rounded-2xl border border-border bg-card p-4 flex flex-col gap-2">
              <div className="flex items-center justify-between text-[12px]">
                <span className="font-semibold text-foreground">Trip budget</span>
                <span className="tabular-nums text-muted-foreground">{budgetUsedPct}%</span>
              </div>
              <Progress value={budgetUsedPct} />
              <div className="text-[11.5px] text-muted-foreground tabular-nums">
                {formatTripMoneyMinor(
                  ledger.remainingBudgetBaseMinor,
                  baseCurrency,
                  displayCurrency
                )}{" "}
                remaining
              </div>
            </div>
          </aside>
        )}
      </div>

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
