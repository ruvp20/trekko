import * as React from "react";
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  Copy,
  Download,
  Edit3,
  History,
  Link2,
  Lock,
  MapPin,
  MessageSquare,
  Receipt,
  Repeat,
  RotateCcw,
  Trash2,
  User,
  ZoomIn,
} from "lucide-react";
import { Avatar } from "@/components/avatar";
import { Badge } from "@/components/badge";
import { Button } from "@/components/button";
import { Dialog } from "@/components/dialog";
import { Sheet } from "@/components/sheet";
import { CategoryIconBadge } from "@/components/planner/category-icon";
import { toast } from "@/components/toast-stack";
import { EXPENSE_CATEGORIES } from "@/data/constants";
import {
  buildExpenseShareSummaryText,
  formatMinorMoney,
  fromMinorUnits,
  getCurrencyMeta,
  getExpensePaidMapMinor,
  getExpenseShareMapMinor,
  getSelfExpenseDeltaMinor,
  mergeTripCategories,
  normalizeExpenseRecord,
  toMinorUnits,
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

function useIsMobileSheet(): boolean {
  const [isMobile, setIsMobile] = React.useState(() =>
    typeof window !== "undefined" ? window.innerWidth < 640 : false
  );
  React.useEffect(() => {
    const mq = window.matchMedia("(max-width: 639px)");
    const update = () => setIsMobile(mq.matches);
    update();
    mq.addEventListener("change", update);
    return () => mq.removeEventListener("change", update);
  }, []);
  return isMobile;
}

export function ExpenseCard({
  expense: rawExpense,
  trip,
  displayCurrency,
  selfId,
  reimbursementProgress,
  onEdit,
  onDuplicate,
  onRefund,
  onRequestDelete,
  onAddComment,
  onEditComment,
  onDeleteComment,
  onOpenDispute,
  onResolveDispute,
  onHydrateReceipt,
  onNavigateToItinerary,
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
  onDuplicate?: (expenseId: string) => void;
  onRefund?: (origExpense: TripExpense, refundOrigMinor: number, notes?: string) => void;
  onRequestDelete: (exp: TripExpense) => void;
  onAddComment: (expenseId: string, text: string) => void;
  onEditComment?: (expenseId: string, commentId: string, text: string) => void;
  onDeleteComment?: (expenseId: string, commentId: string) => void;
  onOpenDispute?: (expenseId: string, reason: string) => void;
  onResolveDispute?: (expenseId: string, disputeId: string, resolutionNote?: string) => void;
  onHydrateReceipt?: (expenseId: string) => Promise<string | null>;
  onNavigateToItinerary?: (dayNumber: number) => void;
  onRecordReimbursement: (exp: TripExpense) => void;
}) {
  const isMobile = useIsMobileSheet();
  const [expanded, setExpanded] = React.useState(false);
  const [commentText, setCommentText] = React.useState("");
  const [editingCommentId, setEditingCommentId] = React.useState<string | null>(null);
  const [editingCommentText, setEditingCommentText] = React.useState("");
  const [showReceiptPreview, setShowReceiptPreview] = React.useState(false);
  const [receiptZoomOpen, setReceiptZoomOpen] = React.useState(false);
  const [loadingReceipt, setLoadingReceipt] = React.useState(false);
  const [showAllVersions, setShowAllVersions] = React.useState(false);
  const [disputePromptOpen, setDisputePromptOpen] = React.useState(false);
  const [disputeReason, setDisputeReason] = React.useState("");
  const [refundDialogOpen, setRefundDialogOpen] = React.useState(false);
  const [refundAmountMajor, setRefundAmountMajor] = React.useState("");
  const [refundNotes, setRefundNotes] = React.useState("");

  const baseCurrency = trip.baseCurrency ?? "INR";
  const exp = React.useMemo(
    () => normalizeExpenseRecord(rawExpense, baseCurrency),
    [baseCurrency, rawExpense]
  );

  const catMeta = resolveCategoryMeta(exp.category, trip.customCategories);
  const { monthShort, dayNum, timeShort, dateGroupLabel } = formatExpenseDateTime(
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
  const totalBaseMinor = exp.baseAmountMinor ?? 0;
  const primaryPayer = memberById.get(payersList[0]?.[0] ?? exp.paidById);
  const totalStr = formatTripMoneyMinor(totalBaseMinor, baseCurrency, displayCurrency);
  const payerLine =
    payersList.length > 1
      ? `Paid by ${payersList.length} people (${totalStr})`
      : primaryPayer?.id === selfId || primaryPayer?.isSelf
        ? `You paid ${totalStr}`
        : `${primaryPayer?.name ?? "Member"} paid ${totalStr}`;

  const linkedStop = exp.linkedStopId
    ? trip.days
        .flatMap((d) => d.stops.map((s) => ({ ...s, dayNumber: d.dayNumber })))
        .find((s) => s.id === exp.linkedStopId)
    : undefined;

  const participantCount = Object.keys(shareMap).length;
  const methodLabel = METHOD_BADGE[exp.splitMethod ?? "equal"] ?? "Equal";
  const openDisputes = (exp.disputes ?? []).filter((d) => d.status === "open");
  const hasReceipt = Boolean(exp.receipt && (exp.receipt.dataUrl || exp.receipt.hasDataUrl || exp.receipt.name));
  const isPdfReceipt = Boolean(
    exp.receipt &&
      (exp.receipt.mimeType === "application/pdf" ||
        exp.receipt.dataUrl?.startsWith("data:application/pdf") ||
        /\.pdf$/i.test(exp.receipt.name))
  );
  const createdByMember = exp.createdById ? memberById.get(exp.createdById) : undefined;
  const lastVersionEntry = exp.versionHistory?.[0];

  const handleToggleReceipt = async () => {
    if (!showReceiptPreview && exp.receipt && !exp.receipt.dataUrl && onHydrateReceipt) {
      setLoadingReceipt(true);
      await onHydrateReceipt(exp.id);
      setLoadingReceipt(false);
    }
    setShowReceiptPreview((s) => !s);
  };

  const handleDownloadReceipt = async () => {
    let url = exp.receipt?.dataUrl;
    if (!url && onHydrateReceipt) {
      setLoadingReceipt(true);
      url = (await onHydrateReceipt(exp.id)) ?? undefined;
      setLoadingReceipt(false);
    }
    if (!url) {
      toast.error("Receipt file unavailable offline");
      return;
    }
    const a = document.createElement("a");
    a.href = url;
    a.download = exp.receipt?.name || `receipt-${exp.id}.jpg`;
    document.body.appendChild(a);
    a.click();
    a.remove();
  };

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

  const origCurrency = exp.originalCurrency ?? baseCurrency;
  const origCfg = getCurrencyMeta(origCurrency);

  const detailContent = (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2.5 text-[12px] text-muted-foreground">
          <span>{dateGroupLabel}</span>
          {exp.location && (
            <span className="inline-flex items-center gap-1 text-foreground">
              <MapPin size={12} className="text-primary" />
              {exp.location}
            </span>
          )}
          {exp.originalCurrency && exp.originalCurrency !== baseCurrency && (
            <span>
              FX: 1 {exp.originalCurrency} = {exp.exchangeRate} {baseCurrency} (
              {exp.rateSource === "manual" ? "Manual rate" : "Static estimate"})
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
          {onDuplicate && (
            <Button
              type="button"
              size="xs"
              variant="outline"
              icon={<Copy size={12} />}
              onClick={() => {
                onDuplicate(exp.id);
                setExpanded(false);
              }}
            >
              Duplicate
            </Button>
          )}
          {onRefund && !exp.isRefund && !exp.isPersonal && (
            <Button
              type="button"
              size="xs"
              variant="outline"
              icon={<RotateCcw size={12} />}
              onClick={() => {
                setRefundAmountMajor(
                  String(fromMinorUnits(exp.originalAmountMinor ?? totalBaseMinor, origCurrency))
                );
                setRefundNotes("");
                setRefundDialogOpen(true);
              }}
            >
              Refund
            </Button>
          )}
          {onOpenDispute && !exp.isPersonal && (
            <Button
              type="button"
              size="xs"
              variant="outline"
              icon={<AlertTriangle size={12} />}
              onClick={() => setDisputePromptOpen(true)}
            >
              Flag split
            </Button>
          )}
          <Button
            type="button"
            size="xs"
            variant="outline"
            icon={<Edit3 size={12} />}
            onClick={() => {
              setExpanded(false);
              onEdit(exp);
            }}
          >
            Edit
          </Button>
          <Button
            type="button"
            size="xs"
            variant="ghost"
            className="text-destructive hover:bg-destructive/10"
            icon={<Trash2 size={12} />}
            onClick={() => {
              setExpanded(false);
              onRequestDelete(exp);
            }}
          >
            Delete
          </Button>
        </div>
      </div>

      {linkedStop && (
        <div className="flex items-center justify-between gap-2 rounded-xl border border-border bg-secondary/25 px-3 py-2 text-[12px]">
          <span className="inline-flex items-center gap-1.5 font-medium text-foreground">
            <Link2 size={13} className="text-primary" />
            Linked itinerary stop: {linkedStop.title} (Day {linkedStop.dayNumber} · {linkedStop.time})
          </span>
          {onNavigateToItinerary && (
            <button
              type="button"
              onClick={() => onNavigateToItinerary(linkedStop.dayNumber)}
              className="text-[11.5px] font-semibold text-primary hover:underline cursor-pointer"
            >
              Open in Plan
            </button>
          )}
        </div>
      )}

      {/* Open or resolved split disputes */}
      {(exp.disputes ?? []).length > 0 && (
        <div className="flex flex-col gap-2 rounded-xl border border-amber-500/35 bg-amber-50/70 p-3">
          <div className="text-[11px] font-semibold uppercase tracking-[0.05em] text-amber-800">
            Split review & disputes ({exp.disputes!.length})
          </div>
          {exp.disputes!.map((d) => (
            <div key={d.id} className="flex flex-wrap items-center justify-between gap-2 text-[12px]">
              <div className="min-w-0">
                <span className="font-semibold text-foreground">{d.raisedByName}:</span>{" "}
                <span className="text-muted-foreground">{d.reason}</span>
                {d.status === "resolved" && (
                  <span className="ml-2 inline-flex items-center gap-1 text-[#16794F] font-medium">
                    <CheckCircle2 size={11} /> Resolved by {d.resolvedByName}
                  </span>
                )}
              </div>
              {d.status === "open" && onResolveDispute && (
                <Button
                  type="button"
                  size="xs"
                  variant="outline"
                  onClick={() => onResolveDispute(exp.id, d.id, "Reviewed with crew")}
                >
                  Mark resolved
                </Button>
              )}
            </div>
          ))}
        </div>
      )}

      <div className="trekko-collapse" data-open={Boolean(disputePromptOpen && onOpenDispute)} inert={!disputePromptOpen || undefined}>
        <div>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!disputeReason.trim() || !onOpenDispute) return;
            onOpenDispute(exp.id, disputeReason);
            setDisputeReason("");
            setDisputePromptOpen(false);
          }}
          className="flex flex-wrap items-center gap-2 rounded-xl border border-border bg-card p-2.5"
        >
          <input
            type="text"
            value={disputeReason}
            onChange={(e) => setDisputeReason(e.target.value)}
            placeholder="Describe what looks off (e.g. Drinks weren't shared equally)…"
            className="h-8 min-w-[200px] flex-1 rounded-lg border border-[var(--border-field)] bg-[var(--surface-field)] px-2.5 text-[12px] outline-none focus:border-primary"
          />
          <Button type="button" size="xs" variant="ghost" onClick={() => setDisputePromptOpen(false)}>
            Cancel
          </Button>
          <Button type="submit" size="xs" variant="primary" disabled={!disputeReason.trim()}>
            Submit flag
          </Button>
        </form>
        </div>
      </div>

      {/* Payers & Participant Share Breakdown */}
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
              const mNet = (exp.isRefund ? -1 : 1) * (paid - share);
              return (
                <div
                  key={m.id}
                  className="flex items-center justify-between gap-2 text-[12.5px] tabular-nums"
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <Avatar name={m.name} size="xs" />
                    <span className="truncate font-medium text-foreground">
                      {m.id === selfId || m.isSelf ? `${m.name} (You)` : m.name}
                    </span>
                  </div>
                  <div className="text-right">
                    {paid > 0 && (
                      <span className="text-muted-foreground mr-2">
                        {exp.isRefund ? "refunded" : "paid"}{" "}
                        {formatTripMoneyMinor(paid, baseCurrency, displayCurrency)}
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
          {(exp.createdAt || createdByMember || lastVersionEntry) && (
            <div className="mt-1 border-t border-border/70 pt-2 text-[10.5px] text-muted-foreground flex flex-wrap justify-between gap-1">
              <span>
                {createdByMember
                  ? `Added by ${createdByMember.isSelf ? `${createdByMember.name} (You)` : createdByMember.name}`
                  : "Added"}{" "}
                {exp.createdAt ? `on ${new Date(exp.createdAt).toLocaleDateString()}` : ""}
                {lastVersionEntry
                  ? ` · Edited by ${lastVersionEntry.editedByName}`
                  : ""}
                {" · "}v{exp.version ?? 1}
              </span>
              {exp.versionHistory && exp.versionHistory.length > 0 && (
                <span className="inline-flex items-center gap-1">
                  <History size={10} />
                  {exp.versionHistory.length} edit(s)
                </span>
              )}
            </div>
          )}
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
                        origCurrency
                      )}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {hasReceipt && exp.receipt && (
            <div className="flex flex-col gap-2">
              <div className="flex items-center justify-between gap-2 rounded-lg border border-border bg-muted/35 p-2">
                <div className="flex items-center gap-2 min-w-0">
                  <Receipt size={14} className="text-primary shrink-0" />
                  <span className="truncate text-[11.5px] font-medium">
                    {exp.receipt.name}
                  </span>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => void handleToggleReceipt()}
                    className="text-[11px] font-semibold text-primary hover:underline cursor-pointer"
                  >
                    {loadingReceipt
                      ? "Loading…"
                      : showReceiptPreview
                        ? "Hide"
                        : "Preview"}
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleDownloadReceipt()}
                    aria-label="Download receipt"
                    className="text-muted-foreground hover:text-primary cursor-pointer"
                  >
                    <Download size={12} />
                  </button>
                </div>
              </div>

              <div
                className="trekko-collapse"
                data-open={Boolean(showReceiptPreview && exp.receipt.dataUrl)}
                inert={!showReceiptPreview || undefined}
              >
                <div>
                {exp.receipt.dataUrl && (
                <div className="relative group">
                  {isPdfReceipt ? (
                    <div className="flex flex-col gap-2 rounded-lg border border-border bg-background p-2">
                      <iframe
                        src={exp.receipt.dataUrl}
                        title={exp.receipt.name}
                        className="h-56 w-full rounded border border-border/60 bg-white"
                      />
                      <div className="flex justify-end gap-2">
                        <a
                          href={exp.receipt.dataUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="text-[11px] font-semibold text-primary hover:underline"
                        >
                          Open PDF
                        </a>
                        <button
                          type="button"
                          onClick={() => setReceiptZoomOpen(true)}
                          className="inline-flex items-center gap-1 text-[11px] font-semibold text-primary hover:underline cursor-pointer"
                        >
                          <ZoomIn size={11} /> Expand
                        </button>
                      </div>
                    </div>
                  ) : (
                    <>
                      <img
                        src={exp.receipt.dataUrl}
                        alt={exp.receipt.name}
                        onClick={() => setReceiptZoomOpen(true)}
                        className="max-h-56 w-full rounded-lg border border-border object-contain bg-background cursor-zoom-in"
                      />
                      <button
                        type="button"
                        onClick={() => setReceiptZoomOpen(true)}
                        className="absolute right-2 bottom-2 inline-flex items-center gap-1 rounded-full bg-black/65 px-2 py-0.5 text-[10.5px] text-white cursor-pointer"
                      >
                        <ZoomIn size={11} /> Zoom
                      </button>
                    </>
                  )}
                </div>
                )}
                </div>
              </div>
            </div>
          )}

          <div>
            <div className="mb-1 flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[0.05em] text-muted-foreground">
              <MessageSquare size={11} />
              Discussion ({exp.comments?.length ?? 0})
            </div>
            {(exp.comments ?? []).length > 0 && (
              <div className="mb-2 flex flex-col gap-1.5">
                {exp.comments!.map((c) => {
                  const isMine = c.authorId === selfId;
                  const isEditingThis = editingCommentId === c.id;
                  return (
                    <div
                      key={c.id}
                      className="rounded-lg bg-muted/45 px-2.5 py-1.5 text-[11.5px]"
                    >
                      {isEditingThis ? (
                        <form
                          onSubmit={(e) => {
                            e.preventDefault();
                            if (!editingCommentText.trim()) return;
                            onEditComment?.(exp.id, c.id, editingCommentText);
                            setEditingCommentId(null);
                          }}
                          className="flex gap-1.5"
                        >
                          <input
                            type="text"
                            value={editingCommentText}
                            onChange={(e) => setEditingCommentText(e.target.value)}
                            className="h-7 flex-1 rounded border border-[var(--border-field)] bg-[var(--surface-field)] px-2 text-[11.5px] outline-none focus:border-primary"
                            autoFocus
                          />
                          <Button type="submit" size="xs" variant="primary">
                            Save
                          </Button>
                          <Button
                            type="button"
                            size="xs"
                            variant="ghost"
                            onClick={() => setEditingCommentId(null)}
                          >
                            Cancel
                          </Button>
                        </form>
                      ) : (
                        <div className="flex items-start justify-between gap-2">
                          <div>
                            <strong className="text-foreground">{c.authorName}:</strong>{" "}
                            <span className="text-muted-foreground">{c.text}</span>
                            {c.editedAt && (
                              <span className="ml-1 text-[10px] text-muted-foreground/75">
                                (edited)
                              </span>
                            )}
                          </div>
                          {isMine && (onEditComment || onDeleteComment) && (
                            <div className="flex items-center gap-1.5 shrink-0 text-[10px]">
                              {onEditComment && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setEditingCommentId(c.id);
                                    setEditingCommentText(c.text);
                                  }}
                                  className="text-muted-foreground hover:text-primary cursor-pointer"
                                >
                                  Edit
                                </button>
                              )}
                              {onDeleteComment && (
                                <button
                                  type="button"
                                  onClick={() => onDeleteComment(exp.id, c.id)}
                                  className="text-muted-foreground hover:text-destructive cursor-pointer"
                                >
                                  Del
                                </button>
                              )}
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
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
                className="h-8 flex-1 rounded-lg border border-[var(--border-field)] bg-[var(--surface-field)] px-2.5 text-[12px] outline-none focus:border-primary"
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

      {exp.versionHistory && exp.versionHistory.length > 0 && (
        <div className="rounded-xl border border-border bg-card p-3">
          <div className="flex items-center justify-between gap-2 mb-1.5">
            <div className="text-[11px] font-semibold uppercase tracking-[0.05em] text-muted-foreground">
              Change history ({exp.versionHistory.length})
            </div>
            {exp.versionHistory.length > 5 && (
              <button
                type="button"
                onClick={() => setShowAllVersions((s) => !s)}
                className="text-[11px] font-semibold text-primary hover:underline cursor-pointer"
              >
                {showAllVersions ? "Show fewer" : `View all (${exp.versionHistory.length})`}
              </button>
            )}
          </div>
          <div className="flex flex-col gap-1 text-[11px] text-muted-foreground">
            {(showAllVersions ? exp.versionHistory : exp.versionHistory.slice(0, 5)).map((v) => (
              <div key={v.version} className="flex items-center justify-between gap-2">
                <span>
                  <strong className="text-foreground">v{v.version}</strong> · {v.editedByName}:{" "}
                  {v.summary}
                </span>
                <span className="tabular-nums shrink-0">
                  {new Date(v.editedAt).toLocaleString()}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );

  return (
    <>
      <div className="trekko-card-hover rounded-2xl border border-border bg-card hover:shadow-xs overflow-hidden">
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
          className="flex items-center gap-3 px-4 py-3 cursor-pointer hover:bg-muted/25 transition-colors"
        >
          {/* Splitwise compact date tile */}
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
              {exp.isRefund && (
                <Badge tone="success" size="sm" icon={<RotateCcw size={10} />}>
                  Refund
                </Badge>
              )}
              {exp.isPersonal && (
                <Badge
                  tone="neutral"
                  size="sm"
                  icon={exp.isPrivate ? <Lock size={10} /> : <User size={10} />}
                >
                  {exp.isPrivate ? "Private" : "Personal"}
                </Badge>
              )}
              {openDisputes.length > 0 && (
                <Badge tone="warning" size="sm" icon={<AlertTriangle size={10} />}>
                  Split flagged
                </Badge>
              )}
              {exp.isReimbursement && reimbursementProgress && (
                <Badge
                  tone={reimbursementProgress.status === "completed" ? "success" : "warning"}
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
              {hasReceipt && (
                <span
                  title="Receipt attached"
                  className="inline-flex items-center gap-0.5 rounded-full bg-secondary px-1.5 py-0.5 text-[10px] font-medium text-primary"
                >
                  <Receipt size={10} />
                </span>
              )}
            </div>

            <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11.5px] text-muted-foreground">
              <span>{payerLine}</span>
              <span>·</span>
              <span>
                {participantCount}{" "}
                {participantCount === 1 ? "person" : "people"}
              </span>
              <span>·</span>
              <span>{catMeta.label}</span>
              {timeShort && (
                <>
                  <span>·</span>
                  <span className="tabular-nums">{timeShort}</span>
                </>
              )}
            </div>
          </div>

          {/* Right Splitwise Receivable / Borrowed Position */}
          <div className="flex items-center gap-2 shrink-0">
            <div className="text-right tabular-nums">
              <div className="text-[13.5px] font-bold text-foreground">
                {exp.isRefund ? `−${totalStr}` : totalStr}
              </div>
              {exp.originalCurrency && exp.originalCurrency !== displayCurrency && (
                <div className="text-[10.5px] text-muted-foreground">
                  {formatMinorMoney(exp.originalAmountMinor ?? 0, exp.originalCurrency)}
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
                  : exp.isRefund
                    ? delta.netMinor > 0
                      ? `credit ${formatTripMoneyMinor(delta.netMinor, baseCurrency, displayCurrency)}`
                      : `adjusted ${formatTripMoneyMinor(Math.abs(delta.netMinor), baseCurrency, displayCurrency)}`
                    : delta.netMinor > 0
                      ? `You lent ${formatTripMoneyMinor(delta.netMinor, baseCurrency, displayCurrency)}`
                      : delta.netMinor < 0
                        ? `You borrowed ${formatTripMoneyMinor(Math.abs(delta.netMinor), baseCurrency, displayCurrency)}`
                        : delta.involved
                          ? `Your share ${formatTripMoneyMinor(delta.shareMinor, baseCurrency, displayCurrency)}`
                          : "Not involved"}
              </div>
            </div>

            <span
              className={`hidden sm:inline-flex text-muted-foreground transition-transform duration-300 ease-[cubic-bezier(0.32,0.72,0,1)] ${
                expanded ? "rotate-180" : ""
              }`}
            >
              <ChevronDown size={16} />
            </span>
          </div>
        </div>

        {/* Desktop Inline Detail Panel */}
        {!isMobile && (
          <div className="trekko-collapse" data-open={expanded} inert={!expanded || undefined}>
            <div>
              <div className="border-t border-border bg-muted/20 px-4 py-4">
                {detailContent}
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Mobile Bottom Sheet Detail Panel */}
      {isMobile && (
        <Sheet
          open={expanded}
          onOpenChange={setExpanded}
          side="bottom"
          title={exp.title}
          description={`${payerLine} · Day ${exp.dayNumber}`}
        >
          {detailContent}
        </Sheet>
      )}

      {/* Zoomed Receipt Dialog */}
      {exp.receipt?.dataUrl && (
        <Dialog
          open={receiptZoomOpen}
          onOpenChange={setReceiptZoomOpen}
          title={exp.receipt.name}
          size="lg"
        >
          <div className="flex flex-col gap-3">
            {isPdfReceipt ? (
              <iframe
                src={exp.receipt.dataUrl}
                title={exp.receipt.name}
                className="h-[70vh] w-full rounded-xl border border-border bg-white"
              />
            ) : (
              <img
                src={exp.receipt.dataUrl}
                alt={exp.receipt.name}
                className="max-h-[70vh] w-full rounded-xl border border-border object-contain bg-muted/20"
              />
            )}
            <div className="flex justify-end gap-2">
              {isPdfReceipt && (
                <a
                  href={exp.receipt.dataUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex h-8 items-center rounded-lg border border-border px-3 text-[12px] font-medium hover:bg-muted"
                >
                  Open PDF
                </a>
              )}
              <Button
                type="button"
                variant="outline"
                size="sm"
                icon={<Download size={13} />}
                onClick={() => void handleDownloadReceipt()}
              >
                Download receipt
              </Button>
            </div>
          </div>
        </Dialog>
      )}

      {/* Partial / Full Refund Dialog */}
      {onRefund && (
        <Dialog
          open={refundDialogOpen}
          onOpenChange={setRefundDialogOpen}
          title={`Record refund for “${exp.title}”`}
          description="Refunds reduce total trip spend and credit participants proportionally without editing historical receipts."
          size="sm"
        >
          {({ close }) => (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                const val = Number(refundAmountMajor);
                const minor = Number.isFinite(val) && val > 0 ? toMinorUnits(val, origCurrency) : 0;
                if (minor <= 0) return;
                onRefund(exp, minor, refundNotes);
                setRefundDialogOpen(false);
                close();
              }}
              className="flex flex-col gap-3"
            >
              <label className="flex flex-col gap-1 text-[12px] font-medium">
                <span>Refund amount ({origCfg.symbol})</span>
                <input
                  type="number"
                  step={origCfg.minorDigits === 0 ? "1" : "0.01"}
                  min="0.01"
                  max={fromMinorUnits(exp.originalAmountMinor ?? totalBaseMinor, origCurrency)}
                  value={refundAmountMajor}
                  onChange={(e) => setRefundAmountMajor(e.target.value)}
                  className="h-9 rounded-xl border border-[var(--border-field)] bg-[var(--surface-field)] px-3 text-[13.5px] font-semibold tabular-nums outline-none focus:border-primary"
                  required
                />
              </label>
              <label className="flex flex-col gap-1 text-[12px] font-medium">
                <span>Note (optional)</span>
                <input
                  type="text"
                  value={refundNotes}
                  onChange={(e) => setRefundNotes(e.target.value)}
                  placeholder="e.g. Partial cancellation credit"
                  className="h-9 rounded-xl border border-[var(--border-field)] bg-[var(--surface-field)] px-3 text-[13px] outline-none focus:border-primary"
                />
              </label>
              <div className="flex justify-end gap-2 pt-1">
                <Button type="button" variant="ghost" onClick={close}>
                  Cancel
                </Button>
                <Button type="submit" variant="primary">
                  Save refund
                </Button>
              </div>
            </form>
          )}
        </Dialog>
      )}
    </>
  );
}
