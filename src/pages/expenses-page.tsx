import * as React from "react"
import { WarningIcon } from "@/components/icons/warning"
import { ArchiveIcon } from "@/components/icons/archive"
import { ArchiveRestoreIcon } from "@/components/icons/archive-restore"
import { CalendarDaysIcon } from "@/components/icons/calendar-days"
import { ChevronLeftIcon } from "@/components/icons/chevron-left"
import { DownloadIcon } from "@/components/icons/download"
import { SlidersIcon } from "@/components/icons/sliders"
import { UsersIcon } from "@/components/icons/users"
import { PrinterIcon } from "@/components/icons/printer"
import { SyncIcon } from "@/components/icons/sync"
import { ScaleIcon } from "@/components/icons/scale"
import { Settings2Icon } from "@/components/icons/settings-2"
import { TrashIcon } from "@/components/icons/trash"
import { Badge } from "@/components/badge"
import { Button } from "@/components/button"
import { Dialog } from "@/components/dialog"
import { DropdownMenu, type MenuEntry } from "@/components/dropdown-menu"
import { EmptyState } from "@/components/empty-state"
import {
  FilterBar,
  matchFilters,
  type Filter,
  type FilterField,
} from "@/components/filter-bar"
import { LiquidTabs } from "@/components/liquid-tabs"
import { ShareInviteDialog } from "@/components/planner/modals"
import { SearchInput } from "@/components/search-input"
import { Select } from "@/components/select"
import { ExpenseCard } from "@/components/expenses/expense-card"
import { ExpensesBalancesView } from "@/components/expenses/expenses-balances-view"
import { toast } from "@/components/toast-stack"
import { CURRENCIES, EXPENSE_CATEGORIES } from "@/data/constants"
import {
  computeFinancialLedger,
  getSelfExpenseDeltaMinor,
  mergeTripCategories,
  normalizeCategoryId,
  normalizeExpenseRecord,
} from "@/lib/expense-engine"
import {
  downloadTripExpensesCsv,
  openPrintableExpenseSummary,
} from "@/lib/expense-export"
import {
  formatExpenseDateTime,
  formatTripMoneyMinor,
  getActiveTripMembers,
  formatTripDateSpan,
} from "@/lib/trip-math"
import { useTrips } from "@/context/trip-context"
import { cn } from "@/lib/utils"
import type { TripExpense } from "@/types/trip"

const ExpensesInsightsView = React.lazy(() =>
  import("@/components/expenses/expenses-insights-view").then(
    ({ ExpensesInsightsView }) => ({
      default: ExpensesInsightsView,
    })
  )
)

type ExpenseSection = "expenses" | "balances" | "insights"

export function ExpensesPage() {
  const {
    activeTrip,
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
    setDeleteGroupId,
  } = useTrips()

  const [section, setSection] = React.useState<ExpenseSection>("expenses")
  const [sectionDir, setSectionDir] = React.useState<"fwd" | "back">("fwd")
  const [leaveGroupId, setLeaveGroupId] = React.useState<string | null>(null)
  const [inviteOpen, setInviteOpen] = React.useState(false)
  const [showFilters, setShowFilters] = React.useState(false)

  const handleChangeSection = (next: ExpenseSection) => {
    const order = ["expenses", "balances", "insights"]
    setSectionDir(
      order.indexOf(next) >= order.indexOf(section) ? "fwd" : "back"
    )
    setSection(next)
  }
  const sectionTransitionClass =
    sectionDir === "fwd" ? "trekko-page-enter" : "trekko-page-enter-back"

  const [quickScope, setQuickScope] = React.useState<
    | "all"
    | "paid"
    | "owed"
    | "shared"
    | "personal"
    | "reimbursement"
    | "settlements"
    | "receipts"
  >("all")
  const [searchQuery, setSearchQuery] = React.useState("")
  const [sortBy, setSortBy] = React.useState<
    "newest" | "oldest" | "highest" | "lowest"
  >("newest")
  const [filters, setFilters] = React.useState<Filter[]>([])
  const [feedLimit, setFeedLimit] = React.useState(50)
  const [showActivityFeed, setShowActivityFeed] = React.useState(false)
  const [activitySearch, setActivitySearch] = React.useState("")
  const [activityActionFilter, setActivityActionFilter] = React.useState("all")
  const [activityMemberFilter, setActivityMemberFilter] = React.useState("all")
  const [activityDateFilter, setActivityDateFilter] = React.useState("all")
  const [activityLimit, setActivityLimit] = React.useState(50)
  const [deleteOpen, setDeleteOpen] = React.useState(false)
  const [deleteTarget, setDeleteTarget] = React.useState<TripExpense | null>(
    null
  )

  const ledger = React.useMemo(
    () => (activeTrip ? computeFinancialLedger(activeTrip) : null),
    [activeTrip]
  )

  const allCategories = React.useMemo(
    () => mergeTripCategories(EXPENSE_CATEGORIES, activeTrip?.customCategories),
    [activeTrip?.customCategories]
  )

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
        get: (row) =>
          row.payers && row.payers.length > 0
            ? row.payers.map((p) => p.memberId)
            : [row.paidById],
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
  )

  const memberNameMap = React.useMemo(
    () => new Map((activeTrip?.members ?? []).map((m) => [m.id, m.name])),
    [activeTrip?.members]
  )

  const filteredSettlements = React.useMemo(() => {
    const q = searchQuery.trim().toLowerCase()
    return [...(activeTrip?.settlements ?? [])]
      .filter((s) => {
        if (!q) return true
        const fromName = memberNameMap.get(s.fromMemberId) ?? ""
        const toName = memberNameMap.get(s.toMemberId) ?? ""
        return (
          fromName.toLowerCase().includes(q) ||
          toName.toLowerCase().includes(q) ||
          s.method.toLowerCase().includes(q) ||
          (s.notes && s.notes.toLowerCase().includes(q)) ||
          (s.referenceId && s.referenceId.toLowerCase().includes(q))
        )
      })
      .sort(
        (a, b) =>
          new Date(b.settledAt).getTime() - new Date(a.settledAt).getTime()
      )
  }, [activeTrip?.settlements, memberNameMap, searchQuery])

  const activityDates = React.useMemo(() => {
    const set = new Set<string>()
    for (const log of activeTrip?.activityLogs ?? []) {
      const iso = log.createdAt.slice(0, 10)
      if (iso) set.add(iso)
    }
    return Array.from(set).sort().reverse()
  }, [activeTrip?.activityLogs])

  if (!activeTrip || !ledger) {
    return (
      <div className="flex flex-col gap-6">
        <div>
          <h1 className="font-heading text-[30px] font-bold tracking-[-0.02em]">
            Expenses
          </h1>
          <p className="mt-1 text-[13.5px] text-muted-foreground">
            Create or join a trip to track shared costs, itemize bills, and
            settle balances.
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
          className="rounded-[22px] border border-border !bg-card"
        />
      </div>
    )
  }

  const baseCurrency = ledger.baseCurrency
  const selfId = ledger.selfId
  const simplifyDebts = activeTrip.simplifyDebts ?? true

  const stopTitleMap = new Map(
    activeTrip.days.flatMap((d) => d.stops.map((s) => [s.id, s.title]))
  )

  const normalizedExpenses = activeTrip.expenses.map((e) => ({
    ...normalizeExpenseRecord(e, baseCurrency),
    category: normalizeCategoryId(e.category),
  }))

  const scopedExpenses = (() => {
    let baseList = normalizedExpenses

    if (quickScope === "paid") {
      baseList = baseList.filter((e) =>
        (e.payers ?? []).some((p) => p.memberId === selfId)
      )
    } else if (quickScope === "owed") {
      baseList = baseList.filter(
        (e) =>
          !e.isPersonal &&
          getSelfExpenseDeltaMinor(e, selfId, baseCurrency).netMinor < 0
      )
    } else if (quickScope === "shared") {
      baseList = baseList.filter((e) => !e.isPersonal && !e.isReimbursement)
    } else if (quickScope === "personal") {
      baseList = baseList.filter((e) => e.isPersonal)
    } else if (quickScope === "reimbursement") {
      baseList = baseList.filter((e) => e.isReimbursement)
    } else if (quickScope === "receipts") {
      baseList = baseList.filter((e) => Boolean(e.receipt))
    }

    if (searchQuery.trim()) {
      const q = searchQuery.trim().toLowerCase()
      baseList = baseList.filter((e) => {
        const stopName = e.linkedStopId
          ? (stopTitleMap.get(e.linkedStopId) ?? "")
          : ""
        const catName =
          allCategories.find((c) => c.id === e.category)?.label ?? e.category
        const peopleMatch = [
          ...(e.payers ?? []).map((p) => memberNameMap.get(p.memberId) ?? ""),
          ...e.splitWithIds.map((id) => memberNameMap.get(id) ?? ""),
        ].some((n) => n.toLowerCase().includes(q))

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
        )
      })
    }

    const afterBar = matchFilters(baseList, filters, filterFields)
    return [...afterBar].sort((a, b) => {
      if (sortBy === "highest") {
        return (b.baseAmountMinor ?? 0) - (a.baseAmountMinor ?? 0)
      }
      if (sortBy === "lowest") {
        return (a.baseAmountMinor ?? 0) - (b.baseAmountMinor ?? 0)
      }
      const aTime = new Date(a.expenseAt ?? a.createdAt ?? 0).getTime()
      const bTime = new Date(b.expenseAt ?? b.createdAt ?? 0).getTime()
      return sortBy === "oldest" ? aTime - bTime : bTime - aTime
    })
  })()

  const groupExpensesByMonthAndDate = (list: TripExpense[]) => {
    const months: {
      monthKey: string
      monthLabel: string
      days: { key: string; label: string; items: TripExpense[] }[]
    }[] = []
    const monthByKey = new Map<string, (typeof months)[number]>()

    for (const exp of list) {
      const iso = exp.expenseAt ?? exp.createdAt
      const d = iso ? new Date(iso) : null
      const valid = d && !Number.isNaN(d.getTime())
      const monthKey = valid
        ? `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`
        : "recent"
      const monthLabel = valid
        ? d
            .toLocaleDateString("en-US", { month: "long", year: "numeric" })
            .toUpperCase()
        : "RECENT"

      let mGroup = monthByKey.get(monthKey)
      if (!mGroup) {
        mGroup = { monthKey, monthLabel, days: [] }
        monthByKey.set(monthKey, mGroup)
        months.push(mGroup)
      }

      const { dateGroupKey, dateGroupLabel } = formatExpenseDateTime(
        iso,
        exp.dateLabel
      )
      let dGroup = mGroup.days.find((g) => g.key === dateGroupKey)
      if (!dGroup) {
        dGroup = { key: dateGroupKey, label: dateGroupLabel, items: [] }
        mGroup.days.push(dGroup)
      }
      dGroup.items.push(exp)
    }
    return months
  }

  const visibleScopedExpenses = scopedExpenses.slice(0, feedLimit)
  const fullMonthGroups = groupExpensesByMonthAndDate(visibleScopedExpenses)

  const filteredLogs = (activeTrip.activityLogs ?? []).filter((log) => {
    if (
      activityActionFilter !== "all" &&
      !log.action.startsWith(activityActionFilter)
    ) {
      return false
    }
    if (
      activityMemberFilter !== "all" &&
      log.actorId !== activityMemberFilter
    ) {
      return false
    }
    if (
      activityDateFilter !== "all" &&
      !log.createdAt.startsWith(activityDateFilter)
    ) {
      return false
    }
    if (!activitySearch.trim()) return true
    const q = activitySearch.trim().toLowerCase()
    return (
      log.summary.toLowerCase().includes(q) ||
      log.actorName.toLowerCase().includes(q) ||
      log.action.toLowerCase().includes(q)
    )
  })

  const visibleLogs = filteredLogs.slice(0, activityLimit)

  const handlePrintPdf = () => {
    try {
      openPrintableExpenseSummary(activeTrip)
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : "Could not open print preview"
      )
    }
  }

  const ownerCanManage = isOwner(activeTrip)
  const leavingMember = ownerCanManage ? undefined : activeTrip.members.find(
    (member) => member.isSelf && member.status !== "left"
  )
  const headerSettingsItems: MenuEntry[] = [
    {
      type: "item",
      id: "invite",
      label: "Invite people",
      onSelect: () => setInviteOpen(true),
    },
    {
      type: "item",
      id: "plan",
      label: "Open itinerary",
      onSelect: () => setActiveTab("plan"),
    },
    {
      type: "item",
      id: "manage",
      label: "Manage trips & invites",
      onSelect: () => setActiveTab("trips"),
    },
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
        setShowActivityFeed(false)
        handleChangeSection("insights")
      },
    },
    {
      type: "item",
      id: "csv",
      label: "Download CSV report",
      icon: <DownloadIcon size={13} />,
      onSelect: () => {
        downloadTripExpensesCsv(activeTrip)
        toast.success("Downloaded CSV expense report")
      },
    },
    {
      type: "item",
      id: "pdf",
      label: "Print / Save PDF report",
      icon: <PrinterIcon size={13} />,
      onSelect: handlePrintPdf,
    },
    ...(leavingMember ? [
      { type: "separator" } as MenuEntry,
      {
        type: "item",
        id: "leave-group",
        label: "Leave group",
        destructive: true,
        onSelect: () => setLeaveGroupId(activeTrip.id),
      } as MenuEntry,
    ] : []),
    ...(ownerCanManage
      ? [
          { type: "separator" } as MenuEntry,
          {
            type: "item",
            id: "archive",
            label: activeTrip.archived
              ? "Reopen completed trip"
              : "Archive / Finish trip",
            icon: activeTrip.archived ? (
              <ArchiveRestoreIcon size={13} />
            ) : (
              <ArchiveIcon size={13} />
            ),
            onSelect: () =>
              toggleTripArchived(activeTrip.id, !activeTrip.archived),
          } as MenuEntry,
          {
            type: "item",
            id: "delete-group",
            label: "Delete group",
            icon: <TrashIcon size={14} />,
            destructive: true,
            onSelect: () => setDeleteGroupId(activeTrip.id),
          } as MenuEntry,
        ]
      : []),
  ]

  const handleEditExpense = (exp: TripExpense) => {
    setEditingExpense(exp)
    setExpenseModalOpen(true)
  }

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
    })
  }

  const members = getActiveTripMembers(activeTrip)
  const selfTransfers = (
    simplifyDebts ? ledger.simplifiedTransfers : ledger.pairwiseTransfers
  ).filter(
    (transfer) =>
      !transfer.settled &&
      (transfer.from.id === selfId || transfer.to.id === selfId)
  )
  const firstTransfer = selfTransfers[0]

  return (
    <div className="trekko-page">
      {/* Sync / Session / Offline Conflict Banners */}
      {(sessionNeedsReauth ||
        failedSyncOps.length > 0 ||
        !isOnline ||
        pendingSyncCount > 0) && (
        <div className="flex flex-col gap-2">
          {sessionNeedsReauth && (
            <div className="bg-elevated flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-pending/40 px-4 py-2.5 text-[12.5px]">
              <span className="font-medium text-pending">
                Session token expired — sign in to resume syncing with
                Cloudflare D1.
              </span>
              <Button
                size="xs"
                variant="primary"
                onClick={() => setLoginModalOpen(true)}
              >
                Sign in again
              </Button>
            </div>
          )}

          {failedSyncOps.map((op) => (
            <div
              key={op.opId}
              className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-destructive/35 bg-card px-4 py-2.5 text-[12px]"
            >
              <div className="flex min-w-0 items-center gap-2">
                <WarningIcon size={14} className="shrink-0 text-destructive" />
                <span className="truncate font-medium text-foreground">
                  {op.label || op.type}:{" "}
                  {op.lastError || "Sync rejected or conflicted"}
                </span>
              </div>
              <div className="flex shrink-0 items-center gap-1.5">
                <Button
                  type="button"
                  size="xs"
                  variant="outline"
                  icon={<SyncIcon size={11} />}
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
            <div className="flex items-center justify-between rounded-xl border border-border bg-secondary/45 px-3.5 py-2 text-[11.5px] font-medium text-primary">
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

      <div className="group-overview">
        <section className="trekko-group-hero">
          {activeTrip.heroImage && (
            <img
              src={activeTrip.heroImage}
              alt=""
              className="trekko-group-cover"
            />
          )}
          <div className="trekko-group-hero-inner">
            <Button
              variant="ghost"
              size="sm"
              className="trekko-text-action"
              icon={<ChevronLeftIcon size={16} />}
              onClick={() => setActiveTab("home")}
            >
              All groups
            </Button>
            <div className="trekko-page-heading">
              <div>
                <h1>{activeTrip.name}</h1>
                <div className="trekko-group-meta">
                  <span>
                    <CalendarDaysIcon size={16} />
                    {formatTripDateSpan(
                      activeTrip.startDate,
                      activeTrip.endDate
                    )}
                  </span>
                  <span>
                    <UsersIcon size={16} />
                    {members.length}{" "}
                    {members.length === 1 ? "member" : "members"}
                  </span>
                  {activeTrip.archived && (
                    <Badge tone="neutral" size="sm">
                      Archived
                    </Badge>
                  )}
                </div>
              </div>
              <DropdownMenu
                label="Group settings"
                align="end"
                items={headerSettingsItems}
                trigger={
                  <Button
                    variant="outline"
                    size="md"
                    icon={<Settings2Icon size={17} />}
                    aria-label="Group settings"
                  >
                    Settings
                  </Button>
                }
              />
            </div>
          </div>
        </section>

        <section className="trekko-group-summary" aria-label="Group balance">
          <div>
            <h2>Your balance</h2>
            <p
              className={`trekko-group-amount ${ledger.selfNetBaseMinor > 0 ? "money-positive" : ledger.selfNetBaseMinor < 0 ? "money-negative" : ""}`}
            >
              {ledger.selfNetBaseMinor === 0
                ? firstTransfer
                  ? "Net balance is zero"
                  : "Settled up"
                : `${ledger.selfNetBaseMinor > 0 ? "You’re owed" : "You owe"} ${formatTripMoneyMinor(Math.abs(ledger.selfNetBaseMinor), baseCurrency, displayCurrency)}`}
            </p>
            {selfTransfers.length > 0 && (
              <details className="trekko-balance-details">
                <summary>Who owes whom</summary>
                <ul>
                  {selfTransfers.map((transfer) => {
                    const outgoing = transfer.from.id === selfId
                    return (
                      <li key={`${transfer.from.id}:${transfer.to.id}`}>
                        {outgoing
                          ? `You owe ${transfer.to.name}`
                          : `${transfer.from.name} owes you`}{" "}
                        <strong>
                          {formatTripMoneyMinor(
                            transfer.amountMinor,
                            baseCurrency,
                            displayCurrency
                          )}
                        </strong>
                      </li>
                    )
                  })}
                </ul>
              </details>
            )}
          </div>
          <Button
            variant="outline"
            size="md"
            icon={<ScaleIcon size={16} />}
            disabled={activeTrip.members.length < 2}
            onClick={() =>
              openSettleUp(
                firstTransfer
                  ? {
                      fromMemberId: firstTransfer.from.id,
                      toMemberId: firstTransfer.to.id,
                      amountMinor: firstTransfer.amountMinor,
                    }
                  : {}
              )
            }
          >
            Settle up
          </Button>
        </section>
      </div>
      <div className="group-tabs">
        <LiquidTabs
          label="Group views"
          size="md"
          value={showActivityFeed ? "activity" : section}
          onValueChange={(value) => {
            setShowActivityFeed(value === "activity")
            handleChangeSection(
              value === "activity" ? "expenses" : (value as ExpenseSection)
            )
          }}
          tabs={[
            { value: "expenses", label: "Expenses" },
            { value: "balances", label: "Balances" },
            { value: "activity", label: "Activity" },
            ...(section === "insights"
              ? [{ value: "insights", label: "Insights" }]
              : []),
          ]}
        />
      </div>

      <div className="min-w-0" key={showActivityFeed ? "activity" : section}>
        {section === "expenses" && (
          <div className={`${sectionTransitionClass} flex flex-col gap-4`}>
            {!showActivityFeed &&
              activeTrip.expenses.length +
                (activeTrip.settlements?.length ?? 0) >
                0 && (
                <div className="flex flex-col gap-3">
                  <div className="flex flex-wrap items-center justify-between gap-2.5">
                    <div className="min-w-[155px] flex-1">
                      <SearchInput
                        shortcut={null}
                        aria-label="Search expenses"
                        placeholder="Search expenses"
                        value={searchQuery}
                        onValueChange={setSearchQuery}
                      />
                    </div>
                    <Button
                      variant="outline"
                      size="md"
                      icon={<SlidersIcon size={16} />}
                      aria-expanded={showFilters}
                      onClick={() => setShowFilters(!showFilters)}
                    >
                      {filters.length ||
                      quickScope !== "all" ||
                      sortBy !== "newest"
                        ? "Filters applied"
                        : "Filters"}
                    </Button>
                  </div>

                  {showFilters && (
                    <div className="flex flex-col gap-3 rounded-xl border border-border bg-card p-3">
                      <div className="w-36">
                        <Select
                          label="Sort expenses"
                          hideLabel
                          size="sm"
                          value={sortBy}
                          onValueChange={(v) =>
                            setSortBy(
                              v as "newest" | "oldest" | "highest" | "lowest"
                            )
                          }
                          options={[
                            { value: "newest", label: "Newest first" },
                            { value: "oldest", label: "Oldest first" },
                            { value: "highest", label: "Highest amount" },
                            { value: "lowest", label: "Lowest amount" },
                          ]}
                        />
                      </div>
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
                              setQuickScope(id)
                              setFeedLimit(50)
                            }}
                            className={cn(
                              "cursor-pointer rounded-full px-2.5 py-1 text-[11.5px] font-medium transition-colors",
                              quickScope === id
                                ? "bg-primary text-primary-foreground"
                                : "bg-muted/60 text-muted-foreground hover:bg-secondary hover:text-foreground"
                            )}
                          >
                            {label}
                          </button>
                        ))}
                      </div>

                      {activeTrip.expenses.length > 0 &&
                        quickScope !== "settlements" && (
                          <FilterBar
                            fields={filterFields}
                            value={filters}
                            onValueChange={setFilters}
                            count={scopedExpenses.length}
                            total={activeTrip.expenses.length}
                            noun={["expense", "expenses"]}
                          />
                        )}
                    </div>
                  )}
                </div>
              )}

            {showActivityFeed ? (
              <div className="flex flex-col gap-3 rounded-2xl border border-border bg-card p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h2 className="font-heading text-[18px] font-bold">
                      Group activity
                    </h2>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <Select
                      label="Member filter"
                      hideLabel
                      size="sm"
                      value={activityMemberFilter}
                      onValueChange={(v) => {
                        setActivityMemberFilter(v)
                        setActivityLimit(50)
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
                          setActivityDateFilter(v)
                          setActivityLimit(50)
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
                        setActivityActionFilter(v)
                        setActivityLimit(50)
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
                        shortcut={null}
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
                            <span className="text-muted-foreground">
                              {log.summary}
                            </span>
                          </div>
                          <div className="flex shrink-0 items-center gap-2">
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
                          Load more history (
                          {filteredLogs.length - visibleLogs.length} remaining)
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
                  className="rounded-[22px] border border-border !bg-card"
                />
              ) : (
                <div className="flex flex-col gap-2">
                  {filteredSettlements.map((st) => {
                    const fromName =
                      memberNameMap.get(st.fromMemberId) ?? "Member"
                    const toName = memberNameMap.get(st.toMemberId) ?? "Member"
                    const tone =
                      st.status === "confirmed"
                        ? "success"
                        : st.status === "rejected" || st.status === "reversed"
                          ? "danger"
                          : "warning"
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
                    )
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
                description={
                  activeTrip.expenses.length === 0
                    ? "Add an expense to start tracking this trip’s costs."
                    : "Try a different search or clear your filters."
                }
                action={
                  activeTrip.expenses.length === 0
                    ? undefined
                    : {
                        label: "Clear search and filters",
                        onAction: () => {
                          setSearchQuery("")
                          setFilters([])
                          setQuickScope("all")
                        },
                      }
                }
                className="rounded-[22px] border border-border !bg-card"
              />
            ) : (
              <div className="flex flex-col gap-5">
                {fullMonthGroups.map((month) => (
                  <div key={month.monthKey} className="flex flex-col gap-3">
                    <div className="px-1 text-[11px] font-bold tracking-[0.08em] text-muted-foreground">
                      {month.monthLabel}
                    </div>
                    {month.days.map((dayGroup) => (
                      <div key={dayGroup.key} className="expense-day">
                        <p className="text-xs font-medium text-muted-foreground">
                          {dayGroup.label}
                        </p>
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
                            onRequestDelete={(expense) => {
                              setDeleteTarget(expense)
                              setDeleteOpen(true)
                            }}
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
                                  (ledger.reimbursementProgressByExpenseId[
                                    reimb.id
                                  ]?.totalMinor ?? 0) -
                                  (ledger.reimbursementProgressByExpenseId[
                                    reimb.id
                                  ]?.reimbursedMinor ?? 0),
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
                      Show more expenses (
                      {scopedExpenses.length - visibleScopedExpenses.length}{" "}
                      more)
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
              onMarkMemberLeft={(memberId) => {
                if (memberId === leavingMember?.id) setLeaveGroupId(activeTrip.id)
                else markMemberLeft(memberId)
              }}
              onReactivateMember={reactivateMember}
              isOwner={isOwner(activeTrip)}
              isCloudAccount={authSession?.mode === "account"}
            />
          </div>
        )}

        {section === "insights" && (
          <div className={sectionTransitionClass}>
            <React.Suspense
              fallback={
                <p role="status" className="text-sm text-muted-foreground">
                  Loading insights…
                </p>
              }
            >
              <ExpensesInsightsView
                trip={activeTrip}
                ledger={ledger}
                displayCurrency={displayCurrency}
                isOwner={isOwner(activeTrip)}
                onSetCategoryBudget={setCategoryBudget}
              />
            </React.Suspense>
          </div>
        )}
      </div>

      <Dialog
        open={Boolean(leavingMember && leaveGroupId === activeTrip.id)}
        onOpenChange={(open) => { if (!open) setLeaveGroupId(null) }}
        title={`Leave ${activeTrip.name}?`}
        description="You’ll lose access to the group. Past expenses and balances will stay in the group’s history."
        size="sm"
      >
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={() => setLeaveGroupId(null)}>Cancel</Button>
          <Button variant="destructive" onClick={() => {
            if (leavingMember && leaveGroupId === activeTrip.id) markMemberLeft(leavingMember.id)
            setLeaveGroupId(null)
          }}>Leave group</Button>
        </div>
      </Dialog>
      <ShareInviteDialog
        trip={activeTrip}
        open={inviteOpen}
        onOpenChange={setInviteOpen}
      />
      <Dialog
        open={deleteOpen}
        onOpenChange={setDeleteOpen}
        onAfterClose={() => setDeleteTarget(null)}
        title={
          deleteTarget ? `Delete “${deleteTarget.title}”?` : "Delete expense"
        }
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
                icon={<TrashIcon size={14} />}
                onClick={() => {
                  if (deleteTarget) {
                    deleteExpense(deleteTarget.id)
                  }
                  close()
                }}
              >
                Delete expense
              </Button>
            </div>
          </div>
        )}
      </Dialog>
    </div>
  )
}
