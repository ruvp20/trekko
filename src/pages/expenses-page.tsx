import * as React from "react";
import { Avatar } from "@/components/avatar";
import { Badge } from "@/components/badge";
import { BalanceMeter } from "@/components/balance-meter";
import { Button } from "@/components/button";
import { EmptyState } from "@/components/empty-state";
import { FilterBar, matchFilters, type Filter, type FilterField } from "@/components/filter-bar";
import { PlusIcon } from "@/components/icons/plus";
import { TrashIcon } from "@/components/icons/trash";
import { WalletIcon } from "@/components/icons/wallet";
import { NumberRoll } from "@/components/number-roll";
import { SegmentedControl } from "@/components/segmented-control";
import { ShareBar, type ShareBarItem } from "@/components/share-bar";
import { SlideToSend } from "@/components/slide-to-send";
import { SpendingRing, type SpendCategory } from "@/components/spending-ring";
import { CategoryIconBadge } from "@/components/planner/category-icon";
import { CURRENCIES, EXPENSE_CATEGORIES } from "@/data/constants";
import {
  computeCategoryBreakdown,
  computeGroupLedger,
  convertINR,
  formatMoney,
  getCurrencyFormatOptions,
  getExpenseShares,
} from "@/lib/trip-math";
import { useTrips } from "@/context/trip-context";
import type { TripExpense } from "@/types/trip";

export function ExpensesPage() {
  const {
    activeTrip,
    currency,
    setExpenseModalOpen,
    setTripModalOpen,
    setJoinModalOpen,
    deleteExpense,
    markSettlementPaid,
  } = useTrips();

  const [quickScope, setQuickScope] = React.useState<"all" | "paid" | "shared">("all");
  const [filters, setFilters] = React.useState<Filter[]>([]);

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

  const filterFields: FilterField<TripExpense>[] = React.useMemo(
    () => [
      {
        id: "category",
        label: "Category",
        type: "option",
        options: EXPENSE_CATEGORIES.map((c) => ({ value: c.id, label: c.label })),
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
    [activeTrip?.members]
  );

  if (!activeTrip || !ledger) {
    return (
      <div className="flex flex-col gap-6">
        <div>
          <h1 className="font-heading text-[30px] font-bold tracking-[-0.02em]">
            Expenses
          </h1>
          <p className="mt-1 text-[13.5px] text-muted-foreground">
            Create or join a trip to track shared costs and settle balances.
          </p>
        </div>
        <EmptyState
          scene="inbox"
          title="No active trip selected"
          description="Start a new trip or join one using a 6-digit invite code."
          action={{
            label: "Create a trip",
            onAction: () => setTripModalOpen(true),
          }}
          secondaryAction={{
            label: "Join with 6-digit code",
            onAction: () => setJoinModalOpen(true),
          }}
          className="!bg-card rounded-[22px] border border-border"
        />
      </div>
    );
  }

  const spendingRingData: SpendCategory[] = categories.map((cat) => ({
    id: cat.id,
    label: cat.label,
    value: cat.value,
    budget: Math.round(convertINR(activeTrip.budgetINR, currency) * 0.4),
    children: cat.children.length > 1 ? cat.children : undefined,
  }));

  const shareBarItems: ShareBarItem[] = activeTrip.members
    .map((m) => ({
      key: m.id,
      label: m.isSelf ? `${m.name} (You)` : m.name,
      value: convertINR(ledger.paidByMemberINR[m.id] ?? 0, currency),
    }))
    .filter((item) => item.value > 0);

  const selfId =
    activeTrip.members.find((m) => m.isSelf)?.id ?? activeTrip.members[0]?.id ?? "";

  const scopedExpenses = (() => {
    let base = activeTrip.expenses;
    if (quickScope === "paid") {
      base = base.filter((e) => e.paidById === selfId);
    } else if (quickScope === "shared") {
      base = base.filter(
        (e) => e.paidById !== selfId && e.splitWithIds.includes(selfId)
      );
    }
    return matchFilters(base, filters, filterFields);
  })();

  const selfNetConverted = convertINR(Math.abs(ledger.selfNetINR), currency);
  const getBackConverted = convertINR(ledger.getBackINR, currency);
  const oweConverted = convertINR(ledger.youOweINR, currency);

  return (
    <div className="flex flex-col gap-7">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-heading text-[30px] font-bold tracking-[-0.02em]">
            Expenses
          </h1>
          <p className="mt-1 text-[13.5px] text-muted-foreground">
            Keep {activeTrip.name} spending balanced across {activeTrip.members.length}{" "}
            {activeTrip.members.length === 1 ? "member" : "members"}.
          </p>
        </div>

        <Button
          variant="primary"
          size="md"
          icon={<PlusIcon size={15} />}
          onClick={() => setExpenseModalOpen(true)}
        >
          Add expense
        </Button>
      </div>

      {/* Balance Card + BalanceMeter */}
      <section className="grid grid-cols-1 gap-5 lg:grid-cols-12 lg:items-stretch">
        <div className="flex flex-col justify-between rounded-[22px] bg-[#06402B] p-6 text-white shadow-[0_14px_38px_rgba(6,64,43,0.18)] lg:col-span-5">
          <div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-semibold tracking-[0.06em] text-white/75 uppercase">
                YOUR BALANCE · {activeTrip.name}
              </span>
              <WalletIcon size={16} className="text-white/80" />
            </div>

            <div className="mt-3 font-heading text-[30px] sm:text-[34px] font-bold tracking-[-0.02em] tabular-nums">
              {ledger.selfNetINR > 0 ? (
                <>
                  You are owed{" "}
                  <NumberRoll
                    value={selfNetConverted}
                    format={moneyFormat}
                    locales={cfg.locale}
                  />
                </>
              ) : ledger.selfNetINR < 0 ? (
                <>
                  You owe{" "}
                  <NumberRoll
                    value={selfNetConverted}
                    format={moneyFormat}
                    locales={cfg.locale}
                  />
                </>
              ) : (
                "All settled up"
              )}
            </div>
          </div>

          <div className="mt-6 flex items-center justify-between border-t border-white/15 pt-4 text-[12px] text-white/85 tabular-nums">
            <span>Owe {formatMoney(ledger.youOweINR, currency)}</span>
            <span>Get back {formatMoney(ledger.getBackINR, currency)}</span>
            <span>You paid {formatMoney(ledger.selfPaidINR, currency)}</span>
          </div>
        </div>

        <div className="lg:col-span-7">
          <BalanceMeter
            title="Group net balance scale"
            inflow={{ label: "Get back", value: getBackConverted, color: "var(--chart-1)" }}
            outflow={{ label: "You owe", value: oweConverted, color: "var(--chart-5)" }}
            format={moneyFormat}
            locales={cfg.locale}
            className="h-full !bg-card"
          />
        </div>
      </section>

      {/* Focused Charts: SpendingRing + ShareBar */}
      <section className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        <div className="lg:col-span-5">
          <SpendingRing
            label={`Spent in ${activeTrip.name}`}
            data={
              spendingRingData.length > 0
                ? spendingRingData
                : [{ id: "none", label: "No spending yet", value: 1 }]
            }
            format={moneyFormat}
            locales={cfg.locale}
            legend
            className="h-full rounded-[26px] border border-border bg-card p-5 shadow-sm"
          />
        </div>

        <div className="lg:col-span-7">
          <ShareBar
            title="Member contributions"
            caption="Paid by traveler · Tap bar to expand ranked list"
            items={
              shareBarItems.length > 0
                ? shareBarItems
                : [{ key: "none", label: "No expenses yet", value: 1 }]
            }
            format={moneyFormat}
            locales={cfg.locale}
            className="h-full !bg-card"
          />
        </div>
      </section>

      {/* Expense Ledger + Settle Up */}
      <section className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <div className="flex flex-col gap-4 lg:col-span-7">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="font-heading text-[20px] font-bold tracking-[-0.02em]">
              Expense ledger
            </h2>
            <SegmentedControl
              label="Expense scope"
              size="sm"
              value={quickScope}
              onValueChange={(v) => setQuickScope(v as "all" | "paid" | "shared")}
              options={[
                { value: "all", label: "All" },
                { value: "paid", label: "You paid" },
                { value: "shared", label: "Shared with you" },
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

          {scopedExpenses.length === 0 ? (
            <EmptyState
              scene={activeTrip.expenses.length === 0 ? "inbox" : "search"}
              title={
                activeTrip.expenses.length === 0
                  ? "No expenses logged yet"
                  : "No expenses match"
              }
              description="Add a hotel advance, meal, or cab ride to track group splits."
              action={{
                label: "Add expense",
                onAction: () => setExpenseModalOpen(true),
              }}
              className="!bg-card rounded-[22px] border border-border"
            />
          ) : (
            <div className="overflow-hidden rounded-2xl border border-border bg-card divide-y divide-border">
              {scopedExpenses.map((exp) => {
                const payer = activeTrip.members.find((m) => m.id === exp.paidById);
                const payerName = payer?.isSelf ? "You" : payer?.name ?? "Member";
                const shares = getExpenseShares(exp);
                const perPerson =
                  exp.splitType === "custom"
                    ? "Custom split"
                    : `${formatMoney(
                        shares[exp.splitWithIds[0]] ?? exp.amountINR,
                        currency
                      )} each`;

                return (
                  <div
                    key={exp.id}
                    className="flex items-center gap-3.5 px-4 py-3.5 transition-colors hover:bg-muted/35"
                  >
                    <CategoryIconBadge category={exp.category} />

                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <span className="truncate text-[13.5px] font-semibold text-foreground">
                          {exp.title}
                        </span>
                        <Badge tone="neutral" size="sm">
                          {`Day ${exp.dayNumber}`}
                        </Badge>
                      </div>
                      <div className="mt-0.5 truncate text-[11.5px] text-muted-foreground">
                        {payerName} paid ·{" "}
                        {exp.splitType === "equal"
                          ? "Split equally"
                          : exp.splitType === "selected"
                            ? `${exp.splitWithIds.length} people`
                            : "Custom %"}{" "}
                        · {exp.dateLabel}
                      </div>
                    </div>

                    <div className="text-right tabular-nums">
                      <div className="text-[13.5px] font-bold text-foreground">
                        {formatMoney(exp.amountINR, currency)}
                      </div>
                      <div className="text-[11px] text-muted-foreground">
                        {perPerson}
                      </div>
                    </div>

                    <Button
                      variant="ghost"
                      size="icon"
                      aria-label={`Delete ${exp.title}`}
                      onClick={() => deleteExpense(exp.id)}
                      icon={<TrashIcon size={14} />}
                    />
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Settle Up */}
        <div className="flex flex-col gap-4 lg:col-span-5">
          <div>
            <h2 className="font-heading text-[20px] font-bold tracking-[-0.02em]">
              Settle up
            </h2>
            <p className="mt-0.5 text-[12px] text-muted-foreground">
              Slide to settle or mark UPI/cash transfers paid.
            </p>
          </div>

          <div className="flex flex-col gap-3 rounded-2xl border border-border bg-card p-4">
            {ledger.transfers.length === 0 ? (
              <p className="py-5 text-center text-[13px] text-muted-foreground">
                Everyone in {activeTrip.name} is balanced.
              </p>
            ) : (
              ledger.transfers.map((tr) => {
                const label = tr.from.isSelf
                  ? `You owe ${tr.to.name}`
                  : tr.to.isSelf
                    ? `${tr.from.name} owes you`
                    : `${tr.from.name} owes ${tr.to.name}`;

                return (
                  <div
                    key={tr.key}
                    className="flex flex-col gap-2.5 rounded-xl border border-border bg-background/60 p-3.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2.5 min-w-0">
                        <Avatar
                          name={tr.from.isSelf ? tr.to.name : tr.from.name}
                          size="sm"
                        />
                        <div className="min-w-0">
                          <div className="truncate text-[13px] font-semibold text-foreground">
                            {label}
                          </div>
                          <div className="text-[11px] text-muted-foreground">
                            UPI or cash · {formatMoney(tr.amountINR, currency)}
                          </div>
                        </div>
                      </div>

                      {tr.settled ? (
                        <Button
                          variant="secondary"
                          size="xs"
                          onClick={() => markSettlementPaid(tr.key, false)}
                        >
                          Settled · Undo
                        </Button>
                      ) : (
                        <Badge tone="warning" size="sm">
                          Pending
                        </Badge>
                      )}
                    </div>

                    {!tr.settled && (
                      <SlideToSend
                        amount={convertINR(tr.amountINR, currency)}
                        format={moneyFormat}
                        locales={cfg.locale}
                        to={{ name: tr.to.isSelf ? tr.from.name : tr.to.name }}
                        labels={{
                          slide: `Slide to mark ${formatMoney(tr.amountINR, currency)} settled`,
                          sending: "Settling…",
                          sent: `Settled with ${tr.to.isSelf ? tr.from.name : tr.to.name}`,
                        }}
                        onSend={async () => {
                          await new Promise((r) => setTimeout(r, 380));
                          markSettlementPaid(tr.key, true);
                        }}
                      />
                    )}
                  </div>
                );
              })
            )}
          </div>
        </div>
      </section>
    </div>
  );
}
