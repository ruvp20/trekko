import * as React from "react";
import {
  Ban,
  Bell,
  CheckCircle2,
  ChevronRight,
  Clock,
  Receipt,
  Repeat,
  RotateCcw,
  UserMinus,
  UserPlus,
  XCircle,
} from "lucide-react";
import { Avatar } from "@/components/avatar";
import { Badge } from "@/components/badge";
import { Button } from "@/components/button";
import { Sheet } from "@/components/sheet";
import { SlideToSend } from "@/components/slide-to-send";
import { Switch } from "@/components/switch";
import { CURRENCIES } from "@/data/constants";
import {
  computeBilateralBreakdown,
  type FinancialLedgerResult,
} from "@/lib/expense-engine";
import {
  formatTripMoneyMinor,
  getCurrencyFormatOptions,
  toDisplayMajorFromBaseMinor,
} from "@/lib/trip-math";
import { cn } from "@/lib/utils";
import type { CurrencyCode, Traveler, Trip, TripExpense } from "@/types/trip";

export function ExpensesBalancesView({
  trip,
  ledger,
  displayCurrency,
  simplifyDebts,
  onToggleSimplify,
  onOpenSettle,
  onSlideSettle,
  onConfirmSettlement,
  onRejectSettlement,
  onCancelSettlement,
  onReverseSettlement,
  onHydrateProof,
  onSendReminder,
  onMarkMemberLeft,
  onReactivateMember,
  isOwner = true,
  isCloudAccount = false,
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
  onSlideSettle: (fromId: string, toId: string, amountMinor: number, canAutoConfirm: boolean) => void;
  onConfirmSettlement: (settlementId: string) => void;
  onRejectSettlement?: (settlementId: string, reason?: string) => void;
  onCancelSettlement?: (settlementId: string) => void;
  onReverseSettlement?: (settlementId: string, reason?: string) => void;
  onHydrateProof?: (settlementId: string) => Promise<string | null>;
  onSendReminder: (fromId: string, toId: string, amountMinor: number) => void;
  onMarkMemberLeft: (memberId: string) => void;
  onReactivateMember: (memberId: string) => void;
  isOwner?: boolean;
  isCloudAccount?: boolean;
}) {
  const baseCurrency = ledger.baseCurrency;
  const selfId = ledger.selfId;
  const cfg = CURRENCIES[displayCurrency];
  const moneyFormat = React.useMemo(
    () => getCurrencyFormatOptions(displayCurrency, true),
    [displayCurrency]
  );
  const [proofModalUrl, setProofModalUrl] = React.useState<string | null>(null);
  const [selectedMember, setSelectedMember] = React.useState<Traveler | null>(null);

  const transfers = simplifyDebts
    ? ledger.simplifiedTransfers
    : ledger.pairwiseTransfers;

  const reimbursements = trip.expenses.filter((e) => e.isReimbursement);
  const settlements = trip.settlements ?? [];
  const allSettled = transfers.length === 0;

  const bilateralDetail = React.useMemo(() => {
    if (!selectedMember || selectedMember.id === selfId) return null;
    return computeBilateralBreakdown(trip, selfId, selectedMember.id);
  }, [selectedMember, selfId, trip]);

  const handleViewProof = async (stId: string, existingUrl?: string) => {
    if (existingUrl) {
      setProofModalUrl(existingUrl);
      return;
    }
    if (onHydrateProof) {
      const fetched = await onHydrateProof(stId);
      if (fetched) setProofModalUrl(fetched);
    }
  };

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
              Tap any member card to inspect shared expenses and bilateral repayment history.
            </p>
          </div>
          <Badge tone={allSettled ? "success" : "primary"} size="sm">
            {allSettled
              ? "Group settled up"
              : `${transfers.length} suggested transfer${transfers.length === 1 ? "" : "s"}`}
          </Badge>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {trip.members.map((m, idx) => {
            const netMinor = ledger.netByMemberBaseMinor[m.id] ?? 0;
            const paidMinor = ledger.sharedPaidByMemberBaseMinor[m.id] ?? 0;
            const shareMinor = ledger.sharedShareByMemberBaseMinor[m.id] ?? 0;
            const sentMinor = ledger.settlementsSentBaseMinor[m.id] ?? 0;
            const recvMinor = ledger.settlementsReceivedBaseMinor[m.id] ?? 0;
            const isLeft = m.status === "left";
            const isSelf = m.id === selfId || Boolean(m.isSelf);

            return (
              <div
                key={m.id}
                role={!isSelf ? "button" : undefined}
                tabIndex={!isSelf ? 0 : undefined}
                onClick={() => {
                  if (!isSelf) setSelectedMember(m);
                }}
                onKeyDown={(e) => {
                  if (!isSelf && (e.key === "Enter" || e.key === " ")) {
                    e.preventDefault();
                    setSelectedMember(m);
                  }
                }}
                style={{ "--stagger": Math.min(idx, 5) } as React.CSSProperties}
                className={cn(
                  "trekko-stagger trekko-card-hover flex flex-col justify-between gap-3 rounded-2xl border border-border bg-card p-4",
                  !isSelf && "cursor-pointer hover:border-primary/40 hover:bg-secondary/15"
                )}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <Avatar name={m.name} size="md" />
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <span className="truncate text-[14px] font-semibold text-foreground">
                          {isSelf ? `${m.name} (You)` : m.name}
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

                  <div className="flex items-center gap-1 shrink-0" onClick={(e) => e.stopPropagation()}>
                    {(isOwner ? !isSelf : isSelf && !isLeft) && (
                      <button
                        type="button"
                        onClick={() =>
                          isLeft ? onReactivateMember(m.id) : onMarkMemberLeft(m.id)
                        }
                        title={
                          isLeft
                            ? "Restore member to new expenses"
                            : isSelf
                              ? "Leave trip (preserves past balances)"
                              : "Mark member as left (preserves past balances)"
                        }
                        className="rounded-lg p-1.5 text-muted-foreground hover:bg-muted hover:text-foreground cursor-pointer"
                      >
                        {isLeft ? <UserPlus size={14} /> : <UserMinus size={14} />}
                      </button>
                    )}
                    {!isSelf && (
                      <ChevronRight size={15} className="text-muted-foreground/70" />
                    )}
                  </div>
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
                {simplifyDebts ? "Simplified repayments" : "Original bilateral debts"}
              </h2>
              <p className="text-[12px] text-muted-foreground">
                {simplifyDebts
                  ? "Reduces unnecessary transfers while keeping everyone's net balance identical (may combine pairs across expenses)."
                  : "Direct member-to-member debts from shared bills minus confirmed repayments."}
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
                Everyone in {trip.name} is completely settled.
              </div>
            ) : (
              transfers.map((tr) => {
                const isSenderSelf = tr.from.id === selfId || Boolean(tr.from.isSelf);
                const isReceiverSelf = tr.to.id === selfId || Boolean(tr.to.isSelf);
                const canSlideConfirm = isReceiverSelf || !isCloudAccount;
                const headline = isSenderSelf
                  ? `You pay ${tr.to.name}`
                  : isReceiverSelf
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
                          name={isSenderSelf ? tr.to.name : tr.from.name}
                          size="sm"
                        />
                        <div className="min-w-0">
                          <div className="truncate text-[13.5px] font-semibold text-foreground">
                            {headline}
                          </div>
                          <div
                            className={cn(
                              "text-[12px] font-bold tabular-nums",
                              isSenderSelf
                                ? "text-[#C0362C]"
                                : isReceiverSelf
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
                        {(isReceiverSelf || isOwner) && !isSenderSelf && (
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
                        )}
                        {(isSenderSelf || isReceiverSelf || !isCloudAccount) && (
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
                            Settle up
                          </Button>
                        )}
                      </div>
                    </div>

                    {(isSenderSelf || isReceiverSelf || !isCloudAccount) && (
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
                          slide: canSlideConfirm
                            ? `Slide to confirm ${formatTripMoneyMinor(
                                tr.amountMinor,
                                baseCurrency,
                                displayCurrency
                              )} received`
                            : `Slide to record ${formatTripMoneyMinor(
                                tr.amountMinor,
                                baseCurrency,
                                displayCurrency
                              )} pending`,
                          sending: canSlideConfirm ? "Confirming…" : "Recording…",
                          sent: canSlideConfirm
                            ? `Confirmed ${tr.from.name} → ${tr.to.name}`
                            : `Logged pending confirmation`,
                        }}
                        onSend={async () => {
                          await new Promise((r) => setTimeout(r, 250));
                          onSlideSettle(
                            tr.from.id,
                            tr.to.id,
                            tr.amountMinor,
                            canSlideConfirm
                          );
                        }}
                      />
                    )}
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
                  Linked repayments reduce remaining reimbursement balance without inflating spend.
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
                          tone={prog?.status === "completed" ? "success" : "warning"}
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
                  Only confirmed repayments adjust outstanding group balances.
                </p>
              </div>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => onOpenSettle({})}
              >
                + Record payment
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
                  const isPending = st.status === "pending_confirmation";
                  const isConfirmed = st.status === "confirmed";
                  const isReceiver = st.toMemberId === selfId;
                  const isSender = st.fromMemberId === selfId || st.createdById === selfId;
                  const canConfirmOrReject = isPending && (isReceiver || !isCloudAccount);
                  const canCancel = isPending && (isSender || !isCloudAccount);
                  const canReverse = isConfirmed && (isReceiver || isOwner || !isCloudAccount);

                  const statusTone = isConfirmed
                    ? "success"
                    : isPending
                      ? "warning"
                      : "neutral";
                  const statusLabel = isConfirmed
                    ? "Confirmed"
                    : isPending
                      ? "Pending confirm"
                      : st.status === "rejected"
                        ? "Rejected"
                        : st.status === "cancelled"
                          ? "Cancelled"
                          : "Reversed";

                  return (
                    <div
                      key={st.id}
                      className={cn(
                        "flex flex-col gap-2 rounded-xl border border-border p-3",
                        isConfirmed || isPending ? "bg-background/60" : "bg-muted/35 opacity-75"
                      )}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="text-[13px] font-semibold text-foreground">
                              {fromName} → {toName}
                            </span>
                            <Badge
                              tone={statusTone}
                              size="sm"
                              icon={
                                isConfirmed ? (
                                  <CheckCircle2 size={10} />
                                ) : isPending ? (
                                  <Clock size={10} />
                                ) : (
                                  <XCircle size={10} />
                                )
                              }
                            >
                              {statusLabel}
                            </Badge>
                            <Badge tone="neutral" size="sm">
                              {st.method.toUpperCase()}
                            </Badge>
                            {st.isAdvancePayment && (
                              <Badge tone="primary" size="sm">
                                Advance
                              </Badge>
                            )}
                          </div>
                          <div className="mt-0.5 flex flex-wrap items-center gap-2 text-[11px] text-muted-foreground">
                            <span>{new Date(st.settledAt).toLocaleString()}</span>
                            {st.referenceId && <span>· Ref: {st.referenceId}</span>}
                            {st.notes && <span>· {st.notes}</span>}
                            {st.rejectionReason && (
                              <span className="text-destructive">· {st.rejectionReason}</span>
                            )}
                            {st.reversalReason && (
                              <span>· Reversed: {st.reversalReason}</span>
                            )}
                            {(st.proofDataUrl || st.hasProofDataUrl) && (
                              <button
                                type="button"
                                onClick={() => void handleViewProof(st.id, st.proofDataUrl)}
                                className="inline-flex items-center gap-1 text-primary hover:underline cursor-pointer"
                              >
                                <Receipt size={11} />
                                Proof
                              </button>
                            )}
                          </div>
                        </div>

                        <span className="text-[13.5px] font-bold tabular-nums text-foreground">
                          {formatTripMoneyMinor(
                            st.baseAmountMinor,
                            baseCurrency,
                            displayCurrency
                          )}
                        </span>
                      </div>

                      {(canConfirmOrReject || canCancel || canReverse) && (
                        <div className="flex flex-wrap items-center justify-end gap-1.5 border-t border-border/60 pt-2">
                          {canConfirmOrReject && (
                            <Button
                              type="button"
                              size="xs"
                              variant="primary"
                              icon={<CheckCircle2 size={11} />}
                              onClick={() => onConfirmSettlement(st.id)}
                            >
                              Confirm received
                            </Button>
                          )}
                          {canConfirmOrReject && onRejectSettlement && (
                            <Button
                              type="button"
                              size="xs"
                              variant="ghost"
                              className="text-destructive hover:bg-destructive/10"
                              icon={<XCircle size={11} />}
                              onClick={() => onRejectSettlement(st.id, "Not received")}
                            >
                              Reject
                            </Button>
                          )}
                          {canCancel && onCancelSettlement && (
                            <Button
                              type="button"
                              size="xs"
                              variant="ghost"
                              icon={<Ban size={11} />}
                              onClick={() => onCancelSettlement(st.id)}
                            >
                              Cancel
                            </Button>
                          )}
                          {canReverse && onReverseSettlement && (
                            <Button
                              type="button"
                              size="xs"
                              variant="ghost"
                              icon={<RotateCcw size={11} />}
                              onClick={() =>
                                onReverseSettlement(st.id, "Reversed by recipient/owner")
                              }
                            >
                              Reverse
                            </Button>
                          )}
                        </div>
                      )}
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

      {/* Member Bilateral Financial Relationship Sheet */}
      <Sheet
        open={Boolean(selectedMember)}
        onOpenChange={(o) => {
          if (!o) setSelectedMember(null);
        }}
        side="right"
        title={selectedMember ? `You & ${selectedMember.name}` : "Member relationship"}
        description="Direct shared bills, confirmed repayments, and current net standing."
        width={440}
      >
        {selectedMember && bilateralDetail && (
          <div className="flex flex-col gap-4">
            <div className="rounded-2xl border border-border bg-card p-4 flex items-center justify-between gap-3">
              <div>
                <div className="text-[11px] font-semibold uppercase tracking-[0.05em] text-muted-foreground">
                  Direct bilateral balance
                </div>
                <div
                  className={cn(
                    "mt-0.5 font-heading text-[22px] font-bold tabular-nums",
                    bilateralDetail.netBalanceMinor > 0
                      ? "text-[#16794F]"
                      : bilateralDetail.netBalanceMinor < 0
                        ? "text-[#C0362C]"
                        : "text-foreground"
                  )}
                >
                  {bilateralDetail.netBalanceMinor > 0
                    ? `${selectedMember.name} owes you ${formatTripMoneyMinor(
                        bilateralDetail.netBalanceMinor,
                        baseCurrency,
                        displayCurrency
                      )}`
                    : bilateralDetail.netBalanceMinor < 0
                      ? `You owe ${selectedMember.name} ${formatTripMoneyMinor(
                          Math.abs(bilateralDetail.netBalanceMinor),
                          baseCurrency,
                          displayCurrency
                        )}`
                      : "Settled directly"}
                </div>
                {bilateralDetail.pendingSettlementMinor > 0 && (
                  <div className="mt-1 text-[11.5px] text-amber-700 font-medium tabular-nums">
                    {formatTripMoneyMinor(
                      bilateralDetail.pendingSettlementMinor,
                      baseCurrency,
                      displayCurrency
                    )}{" "}
                    pending confirmation
                  </div>
                )}
              </div>

              {bilateralDetail.netBalanceMinor !== 0 && (
                <Button
                  type="button"
                  size="sm"
                  variant="primary"
                  onClick={() => {
                    const m = selectedMember;
                    setSelectedMember(null);
                    onOpenSettle({
                      fromMemberId:
                        bilateralDetail.netBalanceMinor < 0 ? selfId : m.id,
                      toMemberId:
                        bilateralDetail.netBalanceMinor < 0 ? m.id : selfId,
                      amountMinor: Math.abs(bilateralDetail.netBalanceMinor),
                    });
                  }}
                >
                  Settle up
                </Button>
              )}
            </div>

            <div>
              <h3 className="text-[12px] font-semibold uppercase tracking-[0.05em] text-muted-foreground mb-2">
                Shared expenses together ({bilateralDetail.sharedExpenses.length})
              </h3>
              {bilateralDetail.sharedExpenses.length === 0 ? (
                <p className="text-[12.5px] text-muted-foreground py-3">
                  No direct shared bills involving both of you yet.
                </p>
              ) : (
                <div className="flex flex-col gap-2">
                  {bilateralDetail.sharedExpenses.map(({ expense: exp, deltaFromAToBMinor }) => (
                    <div
                      key={exp.id}
                      className="flex items-center justify-between gap-2 rounded-xl border border-border bg-card px-3 py-2.5 text-[12.5px]"
                    >
                      <div className="min-w-0">
                        <div className="truncate font-semibold text-foreground">
                          {exp.title}
                        </div>
                        <div className="text-[11px] text-muted-foreground">
                          Day {exp.dayNumber} · Total{" "}
                          {formatTripMoneyMinor(
                            exp.baseAmountMinor ?? 0,
                            baseCurrency,
                            displayCurrency
                          )}
                        </div>
                      </div>
                      <span
                        className={cn(
                          "font-semibold tabular-nums shrink-0",
                          deltaFromAToBMinor > 0
                            ? "text-[#16794F]"
                            : deltaFromAToBMinor < 0
                              ? "text-[#C0362C]"
                              : "text-muted-foreground"
                        )}
                      >
                        {deltaFromAToBMinor > 0
                          ? `+${formatTripMoneyMinor(deltaFromAToBMinor, baseCurrency, displayCurrency)}`
                          : deltaFromAToBMinor < 0
                            ? `−${formatTripMoneyMinor(Math.abs(deltaFromAToBMinor), baseCurrency, displayCurrency)}`
                            : "Even"}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {bilateralDetail.settlements.length > 0 && (
              <div>
                <h3 className="text-[12px] font-semibold uppercase tracking-[0.05em] text-muted-foreground mb-2">
                  Repayments between you ({bilateralDetail.settlements.length})
                </h3>
                <div className="flex flex-col gap-2">
                  {bilateralDetail.settlements.map((s) => (
                    <div
                      key={s.id}
                      className="flex items-center justify-between gap-2 rounded-xl border border-border bg-card px-3 py-2 text-[12px]"
                    >
                      <span>
                        {s.fromMemberId === selfId ? "You paid" : `${selectedMember.name} paid`} ·{" "}
                        {s.method.toUpperCase()} ({s.status.replace(/_/g, " ")})
                      </span>
                      <strong className="tabular-nums">
                        {formatTripMoneyMinor(
                          s.baseAmountMinor,
                          baseCurrency,
                          displayCurrency
                        )}
                      </strong>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}
      </Sheet>
    </div>
  );
}
