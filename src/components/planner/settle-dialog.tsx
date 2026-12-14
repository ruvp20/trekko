import * as React from "react";
import { AlertTriangle, Copy, ExternalLink, Upload } from "lucide-react";
import { Badge } from "@/components/badge";
import { Button } from "@/components/button";
import { Checkbox } from "@/components/checkbox";
import { CurrencyInput } from "@/components/currency-input";
import { DatePicker } from "@/components/date-picker";
import { Dialog } from "@/components/dialog";
import { Input } from "@/components/input";
import { Select } from "@/components/select";
import { TimePicker } from "@/components/time-picker";
import { toast } from "@/components/toast-stack";
import { CURRENCIES } from "@/data/constants";
import {
  computeFinancialLedger,
  convertMinorUnits,
  formatMinorMoney,
  fromMinorUnits,
  getDefaultExchangeRate,
  toMinorUnits,
} from "@/lib/expense-engine";
import { prepareReceiptAttachment } from "@/lib/receipt-ocr";
import { useTrips, type RecordSettlementInput, type SettlePreset } from "@/context/trip-context";
import type { CurrencyCode, SettlementPaymentMethod, Trip } from "@/types/trip";

export function SettleUpDialog() {
  const {
    activeTrip,
    authSession,
    settleModalOpen,
    setSettleModalOpen,
    settlePreset,
    recordSettlement,
  } = useTrips();

  if (!activeTrip) return null;

  const instanceKey = settleModalOpen
    ? `${activeTrip.id}-${settlePreset?.fromMemberId ?? ""}-${settlePreset?.toMemberId ?? ""}-${settlePreset?.amountMinor ?? ""}`
    : "closed";

  return (
    <Dialog
      open={settleModalOpen}
      onOpenChange={setSettleModalOpen}
      title="Settle up"
      description="Record repayments cleanly without increasing trip spending totals."
      size="md"
    >
      {({ close }) => (
        <SettleUpFormBody
          key={instanceKey}
          trip={activeTrip}
          preset={settlePreset}
          isCloudAccount={authSession?.mode === "account"}
          onSave={(input) => {
            recordSettlement(input);
            close();
          }}
          onCancel={close}
        />
      )}
    </Dialog>
  );
}

function SettleUpFormBody({
  trip,
  preset,
  isCloudAccount,
  onSave,
  onCancel,
}: {
  trip: Trip;
  preset: SettlePreset | null;
  isCloudAccount: boolean;
  onSave: (input: RecordSettlementInput) => void;
  onCancel: () => void;
}) {
  const tripBaseCurrency: CurrencyCode = trip.baseCurrency ?? "INR";
  const selfId = trip.members.find((m) => m.isSelf)?.id ?? trip.members[0]?.id ?? "";
  const defaultOtherId = trip.members.find((m) => m.id !== selfId)?.id ?? selfId;

  const [fromMemberId, setFromMemberId] = React.useState(
    () => preset?.fromMemberId ?? selfId
  );
  const [toMemberId, setToMemberId] = React.useState(
    () => preset?.toMemberId ?? defaultOtherId
  );
  const [payCurrency, setPayCurrency] = React.useState<CurrencyCode>(tripBaseCurrency);
  const [exchangeRate, setExchangeRate] = React.useState(1);
  const [amountMajor, setAmountMajor] = React.useState<number | null>(() =>
    preset?.amountMinor ? fromMinorUnits(preset.amountMinor, tripBaseCurrency) : null
  );
  const [method, setMethod] = React.useState<SettlementPaymentMethod>("upi");
  const [upiId, setUpiId] = React.useState("");
  const [referenceId, setReferenceId] = React.useState("");
  const [notes, setNotes] = React.useState(
    () => (preset?.reimbursementExpenseId ? "Reimbursement payment" : "")
  );
  const [settledDate, setSettledDate] = React.useState(() => {
    const n = new Date();
    return `${n.getFullYear()}-${String(n.getMonth() + 1).padStart(2, "0")}-${String(n.getDate()).padStart(2, "0")}`;
  });
  const [settledTime, setSettledTime] = React.useState(() => {
    const n = new Date();
    return `${String(n.getHours()).padStart(2, "0")}:${String(n.getMinutes()).padStart(2, "0")}`;
  });
  const [proofDataUrl, setProofDataUrl] = React.useState<string | undefined>(undefined);
  const isRecipientLogging = toMemberId === selfId;
  const canConfirmDirectly = !isCloudAccount || isRecipientLogging;
  const [confirmImmediately, setConfirmImmediately] = React.useState(canConfirmDirectly);
  const [allowAdvance, setAllowAdvance] = React.useState(false);
  const [idempotencyKey] = React.useState(
    () => `stl-${Date.now()}-${Math.floor(Math.random() * 100000)}`
  );
  const [error, setError] = React.useState<string | null>(null);
  const proofInputRef = React.useRef<HTMLInputElement>(null);

  const ledger = React.useMemo(() => computeFinancialLedger(trip, selfId), [selfId, trip]);
  const outstandingBaseMinor = React.useMemo(() => {
    if (preset?.amountMinor && preset.fromMemberId === fromMemberId && preset.toMemberId === toMemberId) {
      return preset.amountMinor;
    }
    const pairMatch = ledger.pairwiseTransfers.find(
      (t) => t.from.id === fromMemberId && t.to.id === toMemberId
    );
    if (pairMatch) return pairMatch.amountMinor;
    const simpMatch = ledger.simplifiedTransfers.find(
      (t) => t.from.id === fromMemberId && t.to.id === toMemberId
    );
    return simpMatch?.amountMinor ?? 0;
  }, [fromMemberId, ledger.pairwiseTransfers, ledger.simplifiedTransfers, preset, toMemberId]);

  const cfg = CURRENCIES[payCurrency];
  const amountMinor = amountMajor ? toMinorUnits(amountMajor, payCurrency) : 0;
  const convertedBaseMinor = convertMinorUnits(
    amountMinor,
    payCurrency,
    tripBaseCurrency,
    exchangeRate
  );
  const isOverpayment =
    convertedBaseMinor > 0 &&
    (outstandingBaseMinor === 0 || convertedBaseMinor > outstandingBaseMinor);
  const remainingAfterConfirm = Math.max(0, outstandingBaseMinor - convertedBaseMinor);

  const handleCurrencyChange = (nextCur: CurrencyCode) => {
    setPayCurrency(nextCur);
    setExchangeRate(getDefaultExchangeRate(nextCur, tripBaseCurrency));
  };

  const handleProofPick = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    try {
      const att = await prepareReceiptAttachment(file);
      setProofDataUrl(att.dataUrl);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not attach proof.");
    }
  };

  const fromMember = trip.members.find((m) => m.id === fromMemberId);
  const toMember = trip.members.find((m) => m.id === toMemberId);
  const canLaunchUpi =
    method === "upi" &&
    payCurrency === "INR" &&
    amountMajor !== null &&
    amountMajor > 0 &&
    upiId.trim().includes("@");

  const upiIntentHref = canLaunchUpi
    ? `upi://pay?pa=${encodeURIComponent(upiId.trim())}&pn=${encodeURIComponent(toMember?.name ?? "Traveler")}&am=${amountMajor.toFixed(2)}&cu=INR&tn=${encodeURIComponent(`Trekko ${trip.name}`)}`
    : null;

  const handleCopyText = async (txt: string, label: string) => {
    try {
      await navigator.clipboard.writeText(txt);
      toast.success(`Copied ${label}`);
    } catch {
      toast.error("Clipboard unavailable");
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!fromMemberId || !toMemberId || fromMemberId === toMemberId) {
      setError("Sender and receiver must be two different trip members.");
      return;
    }
    if (amountMinor <= 0 || convertedBaseMinor <= 0) {
      setError("Enter a repayment amount greater than 0.");
      return;
    }
    if (exchangeRate <= 0 || !Number.isFinite(exchangeRate)) {
      setError("Enter a valid exchange rate greater than 0.");
      return;
    }
    if (isOverpayment && !allowAdvance) {
      setError("Amount exceeds outstanding balance — confirm advance payment checkbox below or lower amount.");
      return;
    }

    const safeDate = /^\d{4}-\d{2}-\d{2}$/.test(settledDate) ? settledDate : new Date().toISOString().slice(0, 10);
    const safeTime = /^\d{2}:\d{2}$/.test(settledTime) ? settledTime : "12:00";
    const parsedSettled = new Date(`${safeDate}T${safeTime}:00`);

    onSave({
      fromMemberId,
      toMemberId,
      amountMinor,
      currency: payCurrency,
      exchangeRate,
      baseAmountMinor: convertedBaseMinor,
      method,
      settledAt: Number.isNaN(parsedSettled.getTime())
        ? new Date().toISOString()
        : parsedSettled.toISOString(),
      referenceId: referenceId.trim() || undefined,
      proofDataUrl,
      upiId: upiId.trim() || undefined,
      notes: notes.trim() || undefined,
      confirmImmediately: canConfirmDirectly ? confirmImmediately : false,
      isAdvancePayment: isOverpayment && allowAdvance,
      reimbursementExpenseId: preset?.reimbursementExpenseId,
      idempotencyKey,
    });
  };

  const memberOptions = trip.members.map((m) => ({
    value: m.id,
    label: m.isSelf ? `${m.name} (You)` : m.name,
    description: m.status === "left" ? "Left trip (historical balance)" : undefined,
  }));

  return (
    <form onSubmit={handleSubmit} className="flex flex-col gap-4">
      {/* Live Splitwise-style Summary Card */}
      {fromMemberId && toMemberId && fromMemberId !== toMemberId && (
        <div className="rounded-2xl border border-border bg-secondary/35 px-3.5 py-2.5 text-[12.5px] tabular-nums">
          <div className="font-semibold text-foreground">
            {fromMember?.isSelf ? "You pay" : `${fromMember?.name ?? "Member"} pays`}{" "}
            {toMember?.isSelf ? "you" : toMember?.name ?? "Member"}{" "}
            {convertedBaseMinor > 0
              ? formatMinorMoney(convertedBaseMinor, tripBaseCurrency)
              : ""}
          </div>
          <div className="mt-0.5 text-[11.5px] text-muted-foreground">
            {outstandingBaseMinor > 0 ? (
              <>
                Outstanding owed: {formatMinorMoney(outstandingBaseMinor, tripBaseCurrency)} ·{" "}
                Remaining after confirmation:{" "}
                <strong className="text-foreground">
                  {formatMinorMoney(remainingAfterConfirm, tripBaseCurrency)}
                </strong>
              </>
            ) : (
              "No open direct balance between selected pair"
            )}
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <Select
          label="From (payer)"
          value={fromMemberId}
          onValueChange={setFromMemberId}
          options={memberOptions}
        />
        <Select
          label="To (recipient)"
          value={toMemberId}
          onValueChange={(nextId) => {
            setToMemberId(nextId);
            if (isCloudAccount && nextId !== selfId) {
              setConfirmImmediately(false);
            }
          }}
          options={memberOptions}
        />
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <div className="sm:col-span-2">
          <CurrencyInput
            label={`Amount (${cfg.symbol})`}
            currency={cfg.code}
            locale={cfg.locale}
            min={0.01}
            step={payCurrency === "JPY" ? 10 : 1}
            value={amountMajor}
            onValueChange={(v) => {
              setAmountMajor(v);
              if (error) setError(null);
            }}
            placeholder="0.00"
            clearable
          />
        </div>
        <Select
          label="Currency"
          value={payCurrency}
          onValueChange={(v) => handleCurrencyChange(v as CurrencyCode)}
          options={Object.values(CURRENCIES).map((c) => ({
            value: c.code,
            label: `${c.code} (${c.symbol})`,
          }))}
        />
      </div>

      {isOverpayment && (
        <div className="flex flex-col gap-2 rounded-xl border border-amber-500/40 bg-amber-50/70 p-3 text-[12px]">
          <div className="flex items-start gap-2 text-amber-900">
            <AlertTriangle size={15} className="mt-0.5 shrink-0" />
            <span>
              This amount exceeds the current obligation (
              {formatMinorMoney(outstandingBaseMinor, tripBaseCurrency)}). Recording it creates an advance credit.
            </span>
          </div>
          <Checkbox
            checked={allowAdvance}
            onCheckedChange={setAllowAdvance}
            label="Record intentionally as advance / credit payment"
          />
        </div>
      )}

      {payCurrency !== tripBaseCurrency && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-muted/40 px-3 py-2 text-[12px]">
          <div className="flex items-center gap-2">
            <span className="text-muted-foreground">
              Rate (1 {payCurrency} → {tripBaseCurrency}):
            </span>
            <input
              type="number"
              min="0.0001"
              step="0.0001"
              value={exchangeRate}
              onChange={(e) => setExchangeRate(Number(e.target.value) || 0)}
              className="h-7 w-24 rounded-lg border border-[var(--border-field)] bg-[var(--surface-field)] px-2 font-mono text-[12px] tabular-nums outline-none focus:border-primary"
            />
          </div>
          <Badge tone="neutral" size="sm">
            {formatMinorMoney(convertedBaseMinor, tripBaseCurrency)}
          </Badge>
        </div>
      )}

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-12 items-end">
        <div className="sm:col-span-4">
          <Select
            label="Payment method"
            value={method}
            onValueChange={(v) => setMethod(v as SettlementPaymentMethod)}
            options={[
              { value: "upi", label: "UPI" },
              { value: "cash", label: "Cash" },
              { value: "bank", label: "Bank transfer" },
              { value: "card", label: "Card" },
              { value: "other", label: "Other" },
            ]}
          />
        </div>
        <div className="sm:col-span-4">
          <DatePicker
            label="Date"
            value={settledDate}
            onValueChange={(next) => {
              if (next) setSettledDate(next);
            }}
          />
        </div>
        <div className="sm:col-span-4">
          <TimePicker
            label="Time"
            value={settledTime}
            onValueChange={(next) => {
              if (next) setSettledTime(next);
            }}
            hour12
            minuteStep={1}
          />
        </div>
      </div>

      {method === "upi" && (
        <div className="flex flex-col gap-2 rounded-xl border border-border bg-secondary/25 p-3">
          <div className="flex flex-wrap items-end gap-2">
            <div className="min-w-[190px] flex-1">
              <Input
                size="sm"
                label="Recipient UPI ID (optional)"
                placeholder="name@okaxis"
                value={upiId}
                onValueChange={setUpiId}
              />
            </div>
            {upiId.trim() && (
              <Button
                type="button"
                size="xs"
                variant="outline"
                icon={<Copy size={11} />}
                onClick={() => void handleCopyText(upiId.trim(), "UPI ID")}
              >
                Copy UPI
              </Button>
            )}
            {amountMajor !== null && amountMajor > 0 && (
              <Button
                type="button"
                size="xs"
                variant="outline"
                icon={<Copy size={11} />}
                onClick={() => void handleCopyText(String(amountMajor), "amount")}
              >
                Copy amt
              </Button>
            )}
            {upiIntentHref && (
              <a
                href={upiIntentHref}
                onClick={() => setConfirmImmediately(false)}
                className="inline-flex h-8 items-center gap-1.5 rounded-full bg-primary px-3 text-[12px] font-semibold text-primary-foreground hover:opacity-95"
              >
                <ExternalLink size={13} />
                Open UPI app
              </a>
            )}
          </div>
          <p className="text-[11px] text-muted-foreground">
            Launching a UPI app sets status to pending confirmation until the payment is explicitly confirmed.
          </p>
        </div>
      )}

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <Input
          label="Transaction reference (optional)"
          placeholder="UTR / ref #"
          value={referenceId}
          onValueChange={setReferenceId}
        />
        <div className="flex flex-col gap-1.5">
          <span className="text-[12px] font-medium text-foreground">Payment proof</span>
          <input
            ref={proofInputRef}
            type="file"
            accept="image/*,application/pdf"
            onChange={(e) => void handleProofPick(e)}
            className="sr-only"
          />
          <Button
            type="button"
            variant="outline"
            size="md"
            icon={<Upload size={14} />}
            onClick={() => proofInputRef.current?.click()}
          >
            {proofDataUrl ? "Proof attached · Change" : "Upload screenshot"}
          </Button>
        </div>
      </div>

      <Input
        label="Notes (optional)"
        placeholder="e.g. Partial settlement for flights"
        value={notes}
        onValueChange={setNotes}
      />

      <div className="rounded-xl border border-border bg-muted/35 p-3">
        {canConfirmDirectly ? (
          <>
            <Checkbox
              checked={confirmImmediately}
              onCheckedChange={setConfirmImmediately}
              label="Confirm payment completed now"
            />
            <p className="mt-1 pl-6 text-[11px] text-muted-foreground">
              {confirmImmediately
                ? "Balances will update immediately without increasing total trip expenses."
                : "Saved as Pending confirmation until explicitly confirmed."}
            </p>
          </>
        ) : (
          <p className="text-[11.5px] text-muted-foreground">
            Saved as <strong className="text-foreground">Pending confirmation</strong> — {toMember?.name ?? "the recipient"} confirms receipt before balances change.
          </p>
        )}
      </div>

      {error && <p className="text-[12px] font-medium text-destructive">{error}</p>}

      <div className="mt-1 flex items-center justify-end gap-2">
        <Button type="button" variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
        <Button type="submit" variant="primary" disabled={amountMinor <= 0}>
          {canConfirmDirectly && confirmImmediately
            ? "Save confirmed settlement"
            : "Record pending settlement"}
        </Button>
      </div>
    </form>
  );
}
