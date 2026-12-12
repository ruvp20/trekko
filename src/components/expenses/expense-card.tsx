import * as React from "react";
import {
  ChevronDown,
  ChevronUp,
  Copy,
  Edit3,
  Link2,
  Lock,
  MapPin,
  MessageSquare,
  Receipt,
  Repeat,
  Trash2,
  User,
} from "lucide-react";
import { Avatar } from "@/components/avatar";
import { Badge } from "@/components/badge";
import { Button } from "@/components/button";
import { CategoryIconBadge } from "@/components/planner/category-icon";
import { toast } from "@/components/toast-stack";
import { EXPENSE_CATEGORIES } from "@/data/constants";
import {
  buildExpenseShareSummaryText,
  formatMinorMoney,
  getExpensePaidMapMinor,
  getExpenseShareMapMinor,
  getSelfExpenseDeltaMinor,
  mergeTripCategories,
  normalizeExpenseRecord,
} from "@/lib/expense-engine";
import {
  formatExpenseDateTime,
  formatTripMoneyMinor,
  resolveCategoryMeta,
} from "@/lib/trip-math";
import { cn } from "@/lib/utils";
import type { CurrencyCode, Trip, TripExpense } from "@/types/trip";

const METHOD_BADGE: Record<string, string> = {
  equal: "Equal",
  percent: "% Split",
  exact: "Exact",
  shares: "Shares",
  adjustment: "Adjusted",
  reimbursement: "Reimbursement",
  itemized: "Itemized",
  personal: "Personal",
};

export function ExpenseCard({
  expense: rawExpense,
  trip,
  displayCurrency,
  selfId,
  reimbursementProgress,
  onEdit,
  onRequestDelete,
  onAddComment,
  onRecordReimbursement,
}: {
  expense: TripExpense;
  trip: Trip;
  displayCurrency: CurrencyCode;
  selfId: string;
  reimbursementProgress?: {
    reimbursedMinor: number;
    totalMinor: number;
    status: "requested" | "partially_reimbursed" | "completed";
  };
  onEdit: (exp: TripExpense) => void;
  onRequestDelete: (exp: TripExpense) => void;
  onAddComment: (expenseId: string, text: string) => void;
  onRecordReimbursement: (exp: TripExpense) => void;
}) {
  const [expanded, setExpanded] = React.useState(false);
  const [commentText, setCommentText] = React.useState("");
  const [showReceiptPreview, setShowReceiptPreview] = React.useState(false);

  const baseCurrency = trip.baseCurrency ?? "INR";
  const exp = React.useMemo(
    () => normalizeExpenseRecord(rawExpense, baseCurrency),
    [baseCurrency, rawExpense]
  );

  const catMeta = resolveCategoryMeta(exp.category, trip.customCategories);
  const { monthShort, dayNum, timeShort } = formatExpenseDateTime(
    exp.expenseAt,
    exp.dateLabel
  );
  const delta = getSelfExpenseDeltaMinor(exp, selfId, baseCurrency);
  const paidMap = getExpensePaidMapMinor(exp, baseCurrency);
  const shareMap = getExpenseShareMapMinor(exp, baseCurrency);
  const memberById = React.useMemo(
    () => new Map(trip.members.map((m) => [m.id, m])),
    [trip.members]
  );

  const payersList = Object.entries(paidMap);
  const primaryPayer = memberById.get(payersList[0]?.[0] ?? exp.paidById);
  const payerText =
    payersList.length > 1
      ? `${payersList.length} payers`
      : primaryPayer?.isSelf
        ? "You paid"
        : `${primaryPayer?.name ?? "Member"} paid`;

  const linkedStop = exp.linkedStopId
    ? trip.days
        .flatMap((d) => d.stops.map((s) => ({ ...s, dayNumber: d.dayNumber })))
        .find((s) => s.id === exp.linkedStopId)
    : undefined;

  const participantCount = Object.keys(shareMap).length;
  const methodLabel = METHOD_BADGE[exp.splitMethod ?? "equal"] ?? "Equal";

  const handleCopySplit = async (e: React.MouseEvent) => {
    e.stopPropagation();
    const allCats = mergeTripCategories(EXPENSE_CATEGORIES, trip.customCategories);
    const label = allCats.find((c) => c.id === exp.category)?.label ?? exp.category;
    const text = buildExpenseShareSummaryText(exp, trip, label);
    try {
      await navigator.clipboard.writeText(text);
      toast.success("Copied member split details");
    } catch {
      toast.error("Could not access clipboard");
    }
  };

  return (
    <div className="rounded-2xl border border-border bg-card transition-shadow hover:shadow-xs overflow-hidden">
      <div
        role="button"
        tabIndex={0}
        onClick={() => setExpanded((e) => !e)}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            setExpanded((prev) => !prev);
          }
        }}
        className="flex items-center gap-3 px-4 py-3.5 cursor-pointer hover:bg-muted/25 transition-colors"
      >
        {/* Splitwise-style compact date tile */}
        <div className="hidden sm:flex w-10 shrink-0 flex-col items-center justify-center rounded-xl bg-muted/55 py-1.5 text-center tabular-nums">
          <span className="text-[9.5px] font-bold tracking-[0.06em] text-muted-foreground">
            {monthShort}
          </span>
          <span className="text-[14px] font-bold leading-tight text-foreground">
            {dayNum}
          </span>
        </div>

        <CategoryIconBadge
          category={exp.category}
          customCategories={trip.customCategories}
        />

        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="truncate text-[14px] font-semibold text-foreground">
              {exp.title}
            </span>
            <Badge tone="neutral" size="sm">
              {methodLabel}
            </Badge>
            <Badge tone="neutral" size="sm">
              {`Day ${exp.dayNumber}`}
            </Badge>
            {exp.isPersonal && (
              <Badge
                tone="neutral"
                size="sm"
                icon={exp.isPrivate ? <Lock size={10} /> : <User size={10} />}
              >
                {exp.isPrivate ? "Private" : "Personal"}
              </Badge>
            )}
            {exp.isReimbursement && reimbursementProgress && (
              <Badge
                tone={
                  reimbursementProgress.status === "completed"
                    ? "success"
                    : "warning"
                }
                size="sm"
                icon={<Repeat size={10} />}
              >
                {reimbursementProgress.status === "completed"
                  ? "Reimbursed"
                  : reimbursementProgress.status === "partially_reimbursed"
                    ? "Partial reimb."
                    : "Reimburse req."}
              </Badge>
            )}
            {exp.receipt && (
              <span
                title="Receipt attached"
                className="inline-flex items-center gap-0.5 rounded-full bg-secondary px-1.5 py-0.5 text-[10px] font-medium text-primary"
              >
                <Receipt size={10} />
              </span>
            )}
          </div>

          <div className="mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-[11.5px] text-muted-foreground">
            <span>{catMeta.label}</span>
            <span>·</span>
            <span>{payerText}</span>
            <span>·</span>
            <span>
              {participantCount}{" "}
              {participantCount === 1 ? "participant" : "participants"}
            </span>
            {timeShort && (
              <>
                <span>·</span>
                <span className="tabular-nums">{timeShort}</span>
              </>
            )}
            {linkedStop && (
              <span className="inline-flex items-center gap-1 text-primary">
                <Link2 size={11} />
                {linkedStop.title}
              </span>
            )}
          </div>
        </div>

        {/* Paid total & Red/Green personal balance indicator */}
        <div className="flex items-center gap-2.5 shrink-0">
          <div className="text-right tabular-nums">
            <div className="text-[13.5px] font-bold text-foreground">
              {formatTripMoneyMinor(
                exp.baseAmountMinor ?? 0,
                baseCurrency,
                displayCurrency
              )}
            </div>
            {exp.originalCurrency && exp.originalCurrency !== displayCurrency && (
              <div className="text-[10.5px] text-muted-foreground">
                {formatMinorMoney(
                  exp.originalAmountMinor ?? 0,
                  exp.originalCurrency
                )}
              </div>
            )}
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
                  ? `you lent ${formatTripMoneyMinor(delta.netMinor, baseCurrency, displayCurrency)}`
                  : delta.netMinor < 0
                    ? `you owe ${formatTripMoneyMinor(Math.abs(delta.netMinor), baseCurrency, displayCurrency)}`
                    : delta.shareMinor > 0
                      ? `share ${formatTripMoneyMinor(delta.shareMinor, baseCurrency, displayCurrency)}`
                      : "not involved"}
            </div>
          </div>

          <span className="text-muted-foreground">
            {expanded ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
          </span>
        </div>
      </div>

      {expanded && (
        <div className="border-t border-border bg-muted/20 px-4 py-4 flex flex-col gap-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-3 text-[12px] text-muted-foreground">
              {exp.location && (
                <span className="inline-flex items-center gap-1 text-foreground">
                  <MapPin size={12} className="text-primary" />
                  {exp.location}
                </span>
              )}
              {exp.originalCurrency &&
                exp.originalCurrency !== baseCurrency && (
                  <span>
                    Snapshot FX: 1 {exp.originalCurrency} = {exp.exchangeRate}{" "}
                    {baseCurrency}
                  </span>
                )}
              {exp.notes && <span className="italic">“{exp.notes}”</span>}
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              <Button
                type="button"
                size="xs"
                variant="outline"
                icon={<Copy size={12} />}
                onClick={(e) => void handleCopySplit(e)}
              >
                Share split
              </Button>
              {exp.isReimbursement &&
                reimbursementProgress &&
                reimbursementProgress.status !== "completed" && (
                  <Button
                    type="button"
                    size="xs"
                    variant="secondary"
                    icon={<Repeat size={12} />}
                    onClick={() => onRecordReimbursement(exp)}
                  >
                    Record reimbursement
                  </Button>
                )}
              <Button
                type="button"
                size="xs"
                variant="outline"
                icon={<Edit3 size={12} />}
                onClick={() => onEdit(exp)}
              >
                Edit
              </Button>
              <Button
                type="button"
                size="xs"
                variant="ghost"
                className="text-destructive hover:bg-destructive/10"
                icon={<Trash2 size={12} />}
                onClick={() => onRequestDelete(exp)}
              >
                Delete
              </Button>
            </div>
          </div>

          {/* Payers & Participant Share Breakdown (Splitwise detail style) */}
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <div className="rounded-xl border border-border bg-card p-3 flex flex-col gap-2">
              <div className="text-[11px] font-semibold uppercase tracking-[0.05em] text-muted-foreground">
                Contributions & Member Shares
              </div>
              {trip.members
                .filter((m) => (paidMap[m.id] ?? 0) > 0 || (shareMap[m.id] ?? 0) > 0)
                .map((m) => {
                  const paid = paidMap[m.id] ?? 0;
                  const share = shareMap[m.id] ?? 0;
                  const mNet = paid - share;
                  return (
                    <div
                      key={m.id}
                      className="flex items-center justify-between gap-2 text-[12.5px] tabular-nums"
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <Avatar name={m.name} size="xs" />
                        <span className="truncate font-medium text-foreground">
                          {m.isSelf ? `${m.name} (You)` : m.name}
                        </span>
                      </div>
                      <div className="text-right">
                        {paid > 0 && (
                          <span className="text-muted-foreground mr-2">
                            paid {formatTripMoneyMinor(paid, baseCurrency, displayCurrency)}
                          </span>
                        )}
                        <span
                          className={cn(
                            "font-semibold",
                            exp.isPersonal
                              ? "text-foreground"
                              : mNet > 0
                                ? "text-[#16794F]"
                                : mNet < 0
                                  ? "text-[#C0362C]"
                                  : "text-foreground"
                          )}
                        >
                          {share > 0
                            ? `share ${formatTripMoneyMinor(share, baseCurrency, displayCurrency)}`
                            : "share 0"}
                        </span>
                      </div>
                    </div>
                  );
                })}
            </div>

            {/* Itemized details / Receipt / Notes & Comments */}
            <div className="rounded-xl border border-border bg-card p-3 flex flex-col gap-2.5">
              {exp.itemizedBill && exp.itemizedBill.items.length > 0 && (
                <div>
                  <div className="text-[11px] font-semibold uppercase tracking-[0.05em] text-muted-foreground mb-1">
                    Itemized lines
                  </div>
                  <div className="flex flex-col gap-1 text-[11.5px] text-muted-foreground">
                    {exp.itemizedBill.items.map((it) => (
                      <div key={it.id} className="flex justify-between tabular-nums">
                        <span>
                          {it.quantity}× {it.name || "Item"} ({it.assignedToIds.length}p)
                        </span>
                        <span>
                          {formatMinorMoney(
                            Math.max(
                              0,
                              Math.round(it.quantity * it.unitPriceMinor) -
                                (it.discountMinor || 0)
                            ),
                            exp.originalCurrency ?? baseCurrency
                          )}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {exp.receipt && (
                <div className="flex items-center justify-between gap-2 rounded-lg border border-border bg-muted/35 p-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <Receipt size={14} className="text-primary shrink-0" />
                    <span className="truncate text-[11.5px] font-medium">
                      {exp.receipt.name}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setShowReceiptPreview((s) => !s)}
                    className="text-[11px] font-semibold text-primary hover:underline cursor-pointer shrink-0"
                  >
                    {showReceiptPreview ? "Hide image" : "View receipt"}
                  </button>
                </div>
              )}

              {showReceiptPreview && exp.receipt?.dataUrl && (
                <img
                  src={exp.receipt.dataUrl}
                  alt={exp.receipt.name}
                  className="max-h-56 w-full rounded-lg border border-border object-contain bg-background"
                />
              )}

              <div>
                <div className="mb-1 flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[0.05em] text-muted-foreground">
                  <MessageSquare size={11} />
                  Notes & comments ({exp.comments?.length ?? 0})
                </div>
                {(exp.comments ?? []).length > 0 && (
                  <div className="mb-2 flex flex-col gap-1">
                    {exp.comments!.map((c) => (
                      <div
                        key={c.id}
                        className="rounded-lg bg-muted/45 px-2.5 py-1.5 text-[11.5px]"
                      >
                        <strong className="text-foreground">{c.authorName}:</strong>{" "}
                        <span className="text-muted-foreground">{c.text}</span>
                      </div>
                    ))}
                  </div>
                )}
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (!commentText.trim()) return;
                    onAddComment(exp.id, commentText);
                    setCommentText("");
                  }}
                  className="flex gap-1.5"
                >
                  <input
                    type="text"
                    value={commentText}
                    onChange={(e) => setCommentText(e.target.value)}
                    placeholder="Add a comment…"
                    className="h-8 flex-1 rounded-lg border border-border bg-background px-2.5 text-[12px] outline-none focus:border-primary"
                  />
                  <Button
                    type="submit"
                    size="xs"
                    variant="secondary"
                    disabled={!commentText.trim()}
                  >
                    Post
                  </Button>
                </form>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
