import * as React from "react";
import { ExternalLink, Upload } from "lucide-react";
import { Badge } from "@/components/badge";
import { Button } from "@/components/button";
import { Checkbox } from "@/components/checkbox";
import { CurrencyInput } from "@/components/currency-input";
import { DatePicker } from "@/components/date-picker";
import { Dialog } from "@/components/dialog";
import { Input } from "@/components/input";
import { Select } from "@/components/select";
import { TimePicker } from "@/components/time-picker";
import { CURRENCIES } from "@/data/constants";
import {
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
      title="Record a settlement"
      description="Track repayments without increasing trip expenditure totals."
      size="md"
    >
      {({ close }) => (
        <SettleUpFormBody
          key={instanceKey}
          trip={activeTrip}
          preset={settlePreset}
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
  onSave,
  onCancel,
}: {
  trip: Trip;
  preset: SettlePreset | null;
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
  const [confirmImmediately, setConfirmImmediately] = React.useState(true);
  const [idempotencyKey] = React.useState(
    () => `stl-${Date.now()}-${Math.floor(Math.random() * 100000)}`
  );
  const [error, setError] = React.useState<string | null>(null);
  const proofInputRef = React.useRef<HTMLInputElement>(null);

  const cfg = CURRENCIES[payCurrency];
  const amountMinor = amountMajor ? toMinorUnits(amountMajor, payCurrency) : 0;
  const convertedBaseMinor = convertMinorUnits(
    amountMinor,
    payCurrency,
    tripBaseCurrency,
    exchangeRate
  );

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
      confirmImmediately,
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
          onValueChange={setToMemberId}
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
              className="h-7 w-24 rounded-lg border border-border bg-background px-2 font-mono text-[12px] tabular-nums"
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
            <div className="min-w-[200px] flex-1">
              <Input
                size="sm"
                label="Recipient UPI ID (optional)"
                placeholder="name@okaxis"
                value={upiId}
                onValueChange={setUpiId}
              />
            </div>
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
            Opening an external UPI app sets status to pending confirmation until the payment is explicitly confirmed.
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
        <Checkbox
          checked={confirmImmediately}
          onCheckedChange={setConfirmImmediately}
          label="Confirm payment completed now"
        />
        <p className="mt-1 pl-6 text-[11px] text-muted-foreground">
          {confirmImmediately
            ? "Balances will update immediately without increasing total trip expenses."
            : "Will be saved as Pending confirmation until confirmed by recipient or payer."}
        </p>
      </div>

      {error && <p className="text-[12px] font-medium text-destructive">{error}</p>}

      <div className="mt-1 flex items-center justify-end gap-2">
        <Button type="button" variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
        <Button type="submit" variant="primary" disabled={amountMinor <= 0}>
          {confirmImmediately ? "Save confirmed settlement" : "Save pending settlement"}
        </Button>
      </div>
    </form>
  );
}
