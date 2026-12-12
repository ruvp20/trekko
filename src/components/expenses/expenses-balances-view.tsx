import * as React from "react";
import {
  Bell,
  CheckCircle2,
  Clock,
  Receipt,
  Repeat,
  UserMinus,
  UserPlus,
} from "lucide-react";
import { Avatar } from "@/components/avatar";
import { Badge } from "@/components/badge";
import { Button } from "@/components/button";
import { SlideToSend } from "@/components/slide-to-send";
import { Switch } from "@/components/switch";
import { CURRENCIES } from "@/data/constants";
import type { FinancialLedgerResult } from "@/lib/expense-engine";
import {
  formatTripMoneyMinor,
  getCurrencyFormatOptions,
  toDisplayMajorFromBaseMinor,
} from "@/lib/trip-math";
import { cn } from "@/lib/utils";
import type { CurrencyCode, Trip, TripExpense } from "@/types/trip";

export function ExpensesBalancesView({
  trip,
  ledger,
  displayCurrency,
  simplifyDebts,
  onToggleSimplify,
  onOpenSettle,
  onSlideSettle,
  onConfirmSettlement,
  onSendReminder,
  onMarkMemberLeft,
  onReactivateMember,
  isOwner = true,
}: {
  trip: Trip;
  ledger: FinancialLedgerResult;
  displayCurrency: CurrencyCode;
  simplifyDebts: boolean;
  onToggleSimplify: (val: boolean) => void;
  onOpenSettle: (opts: {
    fromMemberId?: string;
    toMemberId?: string;
    amountMinor?: number;
    reimbursementExpenseId?: string;
  }) => void;
  onSlideSettle: (fromId: string, toId: string, amountMinor: number) => void;
  onConfirmSettlement: (settlementId: string) => void;
  onSendReminder: (fromId: string, toId: string, amountMinor: number) => void;
  onMarkMemberLeft: (memberId: string) => void;
  onReactivateMember: (memberId: string) => void;
  isOwner?: boolean;
}) {
  const baseCurrency = ledger.baseCurrency;
  const cfg = CURRENCIES[displayCurrency];
  const moneyFormat = React.useMemo(
    () => getCurrencyFormatOptions(displayCurrency, true),
    [displayCurrency]
  );
  const [proofModalUrl, setProofModalUrl] = React.useState<string | null>(null);

  const transfers = simplifyDebts
    ? ledger.simplifiedTransfers
    : ledger.pairwiseTransfers;

  const reimbursements = trip.expenses.filter((e) => e.isReimbursement);
  const settlements = trip.settlements ?? [];
  const allSettled = transfers.length === 0;

  return (
    <div className="flex flex-col gap-6">
      {/* Group Member Net Balances Grid */}
      <section className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="font-heading text-[20px] font-bold tracking-[-0.02em]">
              Group balances
            </h2>
            <p className="text-[12px] text-muted-foreground">
              Net balance = Paid − Share + Settlements sent − Settlements received
            </p>
          </div>
          <Badge tone={allSettled ? "success" : "primary"} size="sm">
            {allSettled
              ? "Group settled up"
              : `${transfers.length} pending repayment${transfers.length === 1 ? "" : "s"}`}
          </Badge>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {trip.members.map((m) => {
            const netMinor = ledger.netByMemberBaseMinor[m.id] ?? 0;
            const paidMinor = ledger.sharedPaidByMemberBaseMinor[m.id] ?? 0;
            const shareMinor = ledger.sharedShareByMemberBaseMinor[m.id] ?? 0;
            const sentMinor = ledger.settlementsSentBaseMinor[m.id] ?? 0;
            const recvMinor = ledger.settlementsReceivedBaseMinor[m.id] ?? 0;
            const isLeft = m.status === "left";

            return (
              <div
                key={m.id}
                className="flex flex-col justify-between gap-3 rounded-2xl border border-border bg-card p-4"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <Avatar name={m.name} size="md" />
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <span className="truncate text-[14px] font-semibold text-foreground">
                          {m.isSelf ? `${m.name} (You)` : m.name}
                        </span>
                        {isLeft && (
                          <Badge tone="neutral" size="sm">
                            Left trip
                          </Badge>
                        )}
                      </div>
                      <div
                        className={cn(
                          "text-[13px] font-bold tabular-nums",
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

                  {(isOwner ? !m.isSelf : m.isSelf && !isLeft) && (
                    <button
                      type="button"
                      onClick={() =>
                        isLeft ? onReactivateMember(m.id) : onMarkMemberLeft(m.id)
                      }
                      title={
                        isLeft
                          ? "Restore member to new expenses"
                          : m.isSelf
                            ? "Leave trip (preserves past balances)"
                            : "Mark member as left (preserves past balances)"
                      }
                      className="rounded-lg p-1.5 text-muted-foreground hover:bg-muted hover:text-foreground cursor-pointer"
                    >
                      {isLeft ? <UserPlus size={14} /> : <UserMinus size={14} />}
                    </button>
                  )}
                </div>

                <div className="grid grid-cols-2 gap-1.5 border-t border-border pt-2.5 text-[11px] text-muted-foreground tabular-nums">
                  <span>
                    Paid:{" "}
                    <strong className="text-foreground">
                      {formatTripMoneyMinor(paidMinor, baseCurrency, displayCurrency)}
                    </strong>
                  </span>
                  <span>
                    Share:{" "}
                    <strong className="text-foreground">
                      {formatTripMoneyMinor(shareMinor, baseCurrency, displayCurrency)}
                    </strong>
                  </span>
                  <span>
                    Sent:{" "}
                    <strong className="text-foreground">
                      {formatTripMoneyMinor(sentMinor, baseCurrency, displayCurrency)}
                    </strong>
                  </span>
                  <span>
                    Recv:{" "}
                    <strong className="text-foreground">
                      {formatTripMoneyMinor(recvMinor, baseCurrency, displayCurrency)}
                    </strong>
                  </span>
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* Settlement Recommendations with Simplify Debts Toggle */}
      <section className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <div className="flex flex-col gap-3 lg:col-span-6">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="font-heading text-[20px] font-bold tracking-[-0.02em]">
                {simplifyDebts ? "Simplified settlements" : "Pairwise debts"}
              </h2>
              <p className="text-[12px] text-muted-foreground">
                {simplifyDebts
                  ? "Minimum transfers to settle everyone cleanly."
                  : "Original unsimplified member-to-member debts."}
              </p>
            </div>
            <Switch
              checked={simplifyDebts}
              onCheckedChange={onToggleSimplify}
              label="Simplify debts"
            />
          </div>

          <div className="flex flex-col gap-3 rounded-2xl border border-border bg-card p-4">
            {transfers.length === 0 ? (
              <div className="py-6 text-center text-[13px] text-muted-foreground">
                Everyone in {trip.name} is completely balanced.
              </div>
            ) : (
              transfers.map((tr) => {
                const headline = tr.from.isSelf
                  ? `You pay ${tr.to.name}`
                  : tr.to.isSelf
                    ? `${tr.from.name} pays you`
                    : `${tr.from.name} pays ${tr.to.name}`;

                return (
                  <div
                    key={tr.key}
                    className="flex flex-col gap-3 rounded-xl border border-border bg-background/60 p-3.5"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2.5 min-w-0">
                        <Avatar
                          name={tr.from.isSelf ? tr.to.name : tr.from.name}
                          size="sm"
                        />
                        <div className="min-w-0">
                          <div className="truncate text-[13.5px] font-semibold text-foreground">
                            {headline}
                          </div>
                          <div
                            className={cn(
                              "text-[12px] font-bold tabular-nums",
                              tr.from.isSelf
                                ? "text-[#C0362C]"
                                : tr.to.isSelf
                                  ? "text-[#16794F]"
                                  : "text-foreground"
                            )}
                          >
                            {formatTripMoneyMinor(
                              tr.amountMinor,
                              baseCurrency,
                              displayCurrency
                            )}
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center gap-1.5">
                        <Button
                          type="button"
                          size="xs"
                          variant="ghost"
                          icon={<Bell size={12} />}
                          onClick={() =>
                            onSendReminder(tr.from.id, tr.to.id, tr.amountMinor)
                          }
                        >
                          Remind
                        </Button>
                        <Button
                          type="button"
                          size="xs"
                          variant="primary"
                          onClick={() =>
                            onOpenSettle({
                              fromMemberId: tr.from.id,
                              toMemberId: tr.to.id,
                              amountMinor: tr.amountMinor,
                            })
                          }
                        >
                          Record payment
                        </Button>
                      </div>
                    </div>

                    <SlideToSend
                      amount={toDisplayMajorFromBaseMinor(
                        tr.amountMinor,
                        baseCurrency,
                        displayCurrency
                      )}
                      format={moneyFormat}
                      locales={cfg.locale}
                      to={{ name: tr.to.name }}
                      labels={{
                        slide: `Slide to mark ${formatTripMoneyMinor(
                          tr.amountMinor,
                          baseCurrency,
                          displayCurrency
                        )} settled`,
                        sending: "Confirming…",
                        sent: `Confirmed ${tr.from.name} → ${tr.to.name}`,
                      }}
                      onSend={async () => {
                        await new Promise((r) => setTimeout(r, 300));
                        onSlideSettle(tr.from.id, tr.to.id, tr.amountMinor);
                      }}
                    />
                  </div>
                );
              })
            )}
          </div>
        </div>

        {/* Settlement History & Reimbursement Requests */}
        <div className="flex flex-col gap-5 lg:col-span-6">
          {reimbursements.length > 0 && (
            <div className="flex flex-col gap-3">
              <div>
                <h2 className="font-heading text-[18px] font-bold">
                  Reimbursement tracker
                </h2>
                <p className="text-[12px] text-muted-foreground">
                  Linked repayments reduce remaining reimbursement balance cleanly.
                </p>
              </div>
              <div className="flex flex-col gap-2.5 rounded-2xl border border-border bg-card p-4">
                {reimbursements.map((exp: TripExpense) => {
                  const prog = ledger.reimbursementProgressByExpenseId[exp.id];
                  const pct =
                    prog && prog.totalMinor > 0
                      ? Math.round((prog.reimbursedMinor / prog.totalMinor) * 100)
                      : 0;
                  const payer = trip.members.find((m) => m.id === exp.paidById);
                  return (
                    <div
                      key={exp.id}
                      className="flex flex-col gap-2 rounded-xl border border-border bg-background/60 p-3"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="min-w-0">
                          <div className="truncate text-[13px] font-semibold">
                            {exp.title}
                          </div>
                          <div className="text-[11px] text-muted-foreground">
                            {payer?.isSelf ? "You" : payer?.name} requested ·{" "}
                            {exp.reimbursementNotes || `${exp.splitWithIds.length} beneficiaries`}
                          </div>
                        </div>
                        <Badge
                          tone={
                            prog?.status === "completed" ? "success" : "warning"
                          }
                          size="sm"
                        >
                          {prog?.status === "completed"
                            ? "Completed"
                            : prog?.status === "partially_reimbursed"
                              ? `${pct}% reimbursed`
                              : "Pending"}
                        </Badge>
                      </div>
                      <div className="flex items-center justify-between gap-2 text-[11.5px] tabular-nums">
                        <span className="text-muted-foreground">
                          {formatTripMoneyMinor(
                            prog?.reimbursedMinor ?? 0,
                            baseCurrency,
                            displayCurrency
                          )}{" "}
                          of{" "}
                          {formatTripMoneyMinor(
                            prog?.totalMinor ?? 0,
                            baseCurrency,
                            displayCurrency
                          )}
                        </span>
                        {prog && prog.status !== "completed" && (
                          <Button
                            type="button"
                            size="xs"
                            variant="outline"
                            icon={<Repeat size={11} />}
                            onClick={() =>
                              onOpenSettle({
                                fromMemberId: exp.splitWithIds[0],
                                toMemberId: exp.paidById,
                                amountMinor: prog.totalMinor - prog.reimbursedMinor,
                                reimbursementExpenseId: exp.id,
                              })
                            }
                          >
                            Record repayment
                          </Button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          <div className="flex flex-col gap-3">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="font-heading text-[20px] font-bold tracking-[-0.02em]">
                  Settlement history
                </h2>
                <p className="text-[12px] text-muted-foreground">
                  Confirmed repayments reduce outstanding balances without changing trip spend.
                </p>
              </div>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => onOpenSettle({})}
              >
                + Log settlement
              </Button>
            </div>

            <div className="flex flex-col gap-2.5 rounded-2xl border border-border bg-card p-4">
              {settlements.length === 0 ? (
                <p className="py-5 text-center text-[13px] text-muted-foreground">
                  No repayments recorded yet.
                </p>
              ) : (
                settlements.map((st) => {
                  const fromName =
                    trip.members.find((m) => m.id === st.fromMemberId)?.name ?? "Member";
                  const toName =
                    trip.members.find((m) => m.id === st.toMemberId)?.name ?? "Member";
                  const isConfirmed = st.status === "confirmed";
                  return (
                    <div
                      key={st.id}
                      className="flex flex-wrap items-center justify-between gap-2.5 rounded-xl border border-border bg-background/60 p-3"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="text-[13px] font-semibold text-foreground">
                            {fromName} → {toName}
                          </span>
                          <Badge
                            tone={isConfirmed ? "success" : "warning"}
                            size="sm"
                            icon={isConfirmed ? <CheckCircle2 size={10} /> : <Clock size={10} />}
                          >
                            {isConfirmed ? "Confirmed" : "Pending confirm"}
                          </Badge>
                          <Badge tone="neutral" size="sm">
                            {st.method.toUpperCase()}
                          </Badge>
                        </div>
                        <div className="mt-0.5 flex flex-wrap items-center gap-2 text-[11px] text-muted-foreground">
                          <span>{new Date(st.settledAt).toLocaleString()}</span>
                          {st.referenceId && <span>· Ref: {st.referenceId}</span>}
                          {st.notes && <span>· {st.notes}</span>}
                          {st.proofDataUrl && (
                            <button
                              type="button"
                              onClick={() => setProofModalUrl(st.proofDataUrl ?? null)}
                              className="inline-flex items-center gap-1 text-primary hover:underline cursor-pointer"
                            >
                              <Receipt size={11} />
                              Proof
                            </button>
                          )}
                        </div>
                      </div>

                      <div className="flex items-center gap-2">
                        <span className="text-[13.5px] font-bold tabular-nums text-foreground">
                          {formatTripMoneyMinor(
                            st.baseAmountMinor,
                            baseCurrency,
                            displayCurrency
                          )}
                        </span>
                        {!isConfirmed && (
                          <Button
                            type="button"
                            size="xs"
                            variant="primary"
                            onClick={() => onConfirmSettlement(st.id)}
                          >
                            Confirm received
                          </Button>
                        )}
                      </div>
                    </div>
                  );
                })
              )}
            </div>

            {proofModalUrl && (
              <div className="rounded-xl border border-border bg-card p-3 flex flex-col gap-2">
                <div className="flex justify-between items-center text-[12px] font-medium">
                  <span>Attached payment proof</span>
                  <button
                    type="button"
                    onClick={() => setProofModalUrl(null)}
                    className="text-primary hover:underline cursor-pointer"
                  >
                    Close
                  </button>
                </div>
                <img
                  src={proofModalUrl}
                  alt="Payment proof"
                  className="max-h-56 w-full rounded-lg object-contain bg-muted/20"
                />
              </div>
            )}
          </div>
        </div>
      </section>
    </div>
  );
}
