import * as React from "react";
import {
  Camera,
  CheckCircle2,
  Copy,
  FileText,
  ImagePlus,
  Plus,
  Receipt,
  ScanText,
  Sparkles,
  Trash2,
} from "lucide-react";
import { Avatar } from "@/components/avatar";
import { Badge } from "@/components/badge";
import { Button } from "@/components/button";
import { Checkbox } from "@/components/checkbox";
import { CurrencyInput } from "@/components/currency-input";
import { DatePicker } from "@/components/date-picker";
import { Dialog } from "@/components/dialog";
import { Input } from "@/components/input";
import { SegmentedControl } from "@/components/segmented-control";
import { Select } from "@/components/select";
import { Switch } from "@/components/switch";
import { TimePicker } from "@/components/time-picker";
import { toast } from "@/components/toast-stack";
import { CURRENCIES, EXPENSE_CATEGORIES } from "@/data/constants";
import {
  calculateItemizedBill,
  calculateSplitAllocations,
  formatMinorMoney,
  fromMinorUnits,
  getDefaultExchangeRate,
  mergeTripCategories,
  normalizeCategoryId,
  normalizeExpenseRecord,
  toMinorUnits,
} from "@/lib/expense-engine";
import {
  isLocalReceiptOcrSupported,
  parseReceiptText,
  prepareReceiptAttachment,
  tryScanReceiptImage,
  type ExtractedReceiptDraft,
} from "@/lib/receipt-ocr";
import {
  createBlankItemizedSpec,
  ItemizedBillEditor,
} from "@/components/planner/itemized-bill-editor";
import { renderCategoryGlyph } from "@/components/planner/category-icon";
import {
  useTrips,
  type ExpenseDraftPreset,
  type SaveExpenseInput,
} from "@/context/trip-context";
import { cn } from "@/lib/utils";
import type {
  CategoryIconKey,
  CurrencyCode,
  ExpenseCategoryMeta,
  ExpenseReceiptAttachment,
  ItemizedBillSpec,
  SplitMethod,
  Trip,
  TripExpense,
} from "@/types/trip";

const SPLIT_METHOD_TABS: { value: SplitMethod; label: string }[] = [
  { value: "equal", label: "Equal" },
  { value: "percent", label: "%" },
  { value: "exact", label: "Exact" },
  { value: "shares", label: "Shares" },
  { value: "adjustment", label: "Adjust" },
  { value: "reimbursement", label: "Reimburse" },
  { value: "itemized", label: "Itemized" },
  { value: "personal", label: "Personal" },
];

const CUSTOM_ICON_KEYS: { id: CategoryIconKey; label: string }[] = [
  { id: "hotel", label: "Stay" },
  { id: "utensils", label: "Food" },
  { id: "plane", label: "Flight" },
  { id: "train", label: "Train" },
  { id: "car", label: "Taxi" },
  { id: "bag", label: "Shop" },
  { id: "compass", label: "Explore" },
  { id: "ticket", label: "Ticket" },
  { id: "medical", label: "Medical" },
  { id: "sparkles", label: "Custom" },
];

const pad2 = (n: number) => String(n).padStart(2, "0");

function toLocalDateStr(d: Date): string {
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

function toLocalTimeStr(d: Date): string {
  return `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

function combineLocalIso(dateStr: string, timeStr: string): string {
  const safeDate = /^\d{4}-\d{2}-\d{2}$/.test(dateStr) ? dateStr : toLocalDateStr(new Date());
  const safeTime = /^\d{2}:\d{2}$/.test(timeStr) ? timeStr : "12:00";
  const parsed = new Date(`${safeDate}T${safeTime}:00`);
  return Number.isNaN(parsed.getTime()) ? new Date().toISOString() : parsed.toISOString();
}

function computeInitialState(
  trip: Trip,
  editingExpense: TripExpense | null,
  preset: ExpenseDraftPreset | null
) {
  const base = trip.baseCurrency ?? "INR";
  const activeMembers = trip.members.filter((m) => m.status !== "left");
  const activeIds = (activeMembers.length > 0 ? activeMembers : trip.members).map(
    (m) => m.id
  );
  const selfId =
    trip.members.find((m) => m.isSelf && m.status !== "left")?.id ??
    activeIds[0] ??
    "";

  const initPct = (ids: string[]) => {
    const m: Record<string, number> = {};
    if (ids.length === 0) return m;
    const even = Math.floor(10000 / ids.length);
    ids.forEach((id, idx) => {
      m[id] = (idx === 0 ? 10000 - even * (ids.length - 1) : even) / 100;
    });
    return m;
  };

  const initShares = (ids: string[]) => {
    const m: Record<string, number> = {};
    for (const id of ids) m[id] = 1;
    return m;
  };

  if (editingExpense) {
    const norm = normalizeExpenseRecord(editingExpense, base);
    const origCur = norm.originalCurrency ?? base;
    const origMinor = norm.originalAmountMinor ?? norm.baseAmountMinor ?? 0;
    const origMajor = fromMinorUnits(origMinor, origCur);
    const payers = norm.payers ?? [
      { memberId: norm.paidById, paidMinor: norm.baseAmountMinor ?? 0 },
    ];
    const payerOrigMap: Record<string, number> = {};
    const baseTotal = Math.max(1, norm.baseAmountMinor ?? 0);
    payers.forEach((p) => {
      payerOrigMap[p.memberId] = Math.round((origMinor * p.paidMinor) / baseTotal);
    });

    const participantIds =
      norm.splitWithIds.length > 0 ? [...norm.splitWithIds] : activeIds;
    const pcts: Record<string, number> = {};
    const exacts: Record<string, number> = {};
    const shs: Record<string, number> = {};
    const adjs: Record<string, number> = {};
    for (const s of norm.shares ?? []) {
      if (s.percentBps !== undefined) pcts[s.memberId] = s.percentBps / 100;
      exacts[s.memberId] =
        s.exactMinor !== undefined
          ? s.exactMinor
          : Math.round((origMinor * s.shareMinor) / baseTotal);
      if (s.weightShares !== undefined) shs[s.memberId] = s.weightShares / 1000;
      if (s.adjustmentMinor !== undefined) adjs[s.memberId] = s.adjustmentMinor;
    }

    const editDt = norm.expenseAt ? new Date(norm.expenseAt) : new Date();
    const safeEditDt = Number.isNaN(editDt.getTime()) ? new Date() : editDt;

    return {
      title: norm.title,
      originalCurrency: origCur,
      exchangeRate: norm.exchangeRate ?? 1,
      amountMajor: origMajor > 0 ? origMajor : null,
      category: normalizeCategoryId(norm.category),
      subCategory: norm.subCategory || "",
      dayNumber: String(norm.dayNumber || 1),
      expenseDate: toLocalDateStr(safeEditDt),
      expenseTime: toLocalTimeStr(safeEditDt),
      linkedStopId: norm.linkedStopId ?? "",
      location: norm.location ?? "",
      notes: norm.notes ?? "",
      multiPayer: payers.length > 1,
      singlePayerId: payers[0]?.memberId ?? selfId,
      payerAmountsOrigMinor: payerOrigMap,
      splitMethod: (norm.splitMethod ?? "equal") as SplitMethod,
      selectedIds: participantIds,
      percentByMember: Object.keys(pcts).length > 0 ? pcts : initPct(participantIds),
      exactOrigByMember: exacts,
      sharesByMember:
        Object.keys(shs).length > 0 ? shs : initShares(participantIds),
      adjustmentOrigByMember: adjs,
      reimbNotes: norm.reimbursementNotes ?? "",
      itemizedBill: norm.itemizedBill ?? createBlankItemizedSpec(participantIds),
      isPrivate: Boolean(norm.isPrivate),
      receipt: norm.receipt,
      showExtras: Boolean(
        norm.location || norm.notes || norm.linkedStopId || norm.receipt
      ),
      idempotencyKey: norm.idempotencyKey ?? `exp-edit-${Date.now()}`,
    };
  }

  const presetMethod: SplitMethod = preset?.splitMethod ?? "equal";
  const defaultSelected =
    presetMethod === "reimbursement"
      ? activeIds.filter((id) => id !== selfId)
      : activeIds;
  const resolvedParticipants =
    defaultSelected.length > 0 ? defaultSelected : activeIds;

  const now = new Date();
  return {
    title: preset?.title ?? "",
    originalCurrency: base,
    exchangeRate: 1,
    amountMajor: preset?.originalAmountMajor ?? null,
    category: "food",
    subCategory: "",
    dayNumber: String(preset?.dayNumber ?? 1),
    expenseDate: toLocalDateStr(now),
    expenseTime: toLocalTimeStr(now),
    linkedStopId: preset?.linkedStopId ?? "",
    location: "",
    notes: "",
    multiPayer: false,
    singlePayerId: selfId,
    payerAmountsOrigMinor: {} as Record<string, number>,
    splitMethod: presetMethod,
    selectedIds: resolvedParticipants,
    percentByMember: initPct(resolvedParticipants),
    exactOrigByMember: {} as Record<string, number>,
    sharesByMember: initShares(activeIds),
    adjustmentOrigByMember: {} as Record<string, number>,
    reimbNotes: "",
    itemizedBill: createBlankItemizedSpec(resolvedParticipants),
    isPrivate: false,
    receipt: undefined as ExpenseReceiptAttachment | undefined,
    showExtras: Boolean(preset?.linkedStopId),
    idempotencyKey: `exp-${Date.now()}-${Math.floor(Math.random() * 100000)}`,
  };
}

export function ExpenseEditorDialog() {
  const {
    activeTrip,
    currency: displayCurrency,
    expenseModalOpen,
    setExpenseModalOpen,
    editingExpense,
    setEditingExpense,
    expenseDraftPreset,
    saveExpense,
    createCustomCategory,
  } = useTrips();

  if (!activeTrip) return null;

  const instanceKey = expenseModalOpen
    ? `${activeTrip.id}-${editingExpense?.id ?? "new"}-${expenseDraftPreset?.splitMethod ?? "eq"}-${expenseDraftPreset?.dayNumber ?? 1}-${expenseDraftPreset?.linkedStopId ?? ""}`
    : "closed";

  return (
    <Dialog
      open={expenseModalOpen}
      onOpenChange={(open) => {
        setExpenseModalOpen(open);
        if (!open) setEditingExpense(null);
      }}
      title={editingExpense ? `Edit “${editingExpense.title}”` : "Add an expense"}
      description={`Split across ${activeTrip.name} (${activeTrip.members.length} ${activeTrip.members.length === 1 ? "member" : "members"})`}
      size="lg"
    >
      {({ close }) => (
        <ExpenseEditorBody
          key={instanceKey}
          trip={activeTrip}
          displayCurrency={displayCurrency}
          editingExpense={editingExpense}
          preset={expenseDraftPreset}
          onCreateCustomCategory={createCustomCategory}
          onSave={(input) => {
            saveExpense(input, editingExpense);
            setEditingExpense(null);
            close();
          }}
          onCancel={close}
        />
      )}
    </Dialog>
  );
}

function ExpenseEditorBody({
  trip,
  displayCurrency,
  editingExpense,
  preset,
  onCreateCustomCategory,
  onSave,
  onCancel,
}: {
  trip: Trip;
  displayCurrency: CurrencyCode;
  editingExpense: TripExpense | null;
  preset: ExpenseDraftPreset | null;
  onCreateCustomCategory: (input: {
    label: string;
    iconKey: CategoryIconKey;
    defaultSub?: string;
  }) => ExpenseCategoryMeta | null;
  onSave: (input: SaveExpenseInput) => void;
  onCancel: () => void;
}) {
  const tripBaseCurrency: CurrencyCode =
    trip.baseCurrency ?? displayCurrency ?? "INR";

  const [init] = React.useState(() =>
    computeInitialState(trip, editingExpense, preset)
  );

  const [title, setTitle] = React.useState(init.title);
  const [originalCurrency, setOriginalCurrency] = React.useState<CurrencyCode>(
    init.originalCurrency
  );
  const [exchangeRate, setExchangeRate] = React.useState(init.exchangeRate);
  const [amountMajor, setAmountMajor] = React.useState<number | null>(init.amountMajor);
  const [category, setCategory] = React.useState(init.category);
  const [subCategory, setSubCategory] = React.useState(init.subCategory);
  const [dayNumber, setDayNumber] = React.useState(init.dayNumber);
  const [expenseDate, setExpenseDate] = React.useState(init.expenseDate);
  const [expenseTime, setExpenseTime] = React.useState(init.expenseTime);
  const [linkedStopId, setLinkedStopId] = React.useState(init.linkedStopId);
  const [location, setLocation] = React.useState(init.location);
  const [notes, setNotes] = React.useState(init.notes);

  const [multiPayer, setMultiPayer] = React.useState(init.multiPayer);
  const [singlePayerId, setSinglePayerId] = React.useState(init.singlePayerId);
  const [payerAmountsOrigMinor, setPayerAmountsOrigMinor] = React.useState(
    init.payerAmountsOrigMinor
  );

  const [splitMethod, setSplitMethod] = React.useState<SplitMethod>(init.splitMethod);
  const [selectedIds, setSelectedIds] = React.useState(init.selectedIds);
  const [percentByMember, setPercentByMember] = React.useState(init.percentByMember);
  const [exactOrigByMember, setExactOrigByMember] = React.useState(
    init.exactOrigByMember
  );
  const [sharesByMember, setSharesByMember] = React.useState(init.sharesByMember);
  const [adjustmentOrigByMember, setAdjustmentOrigByMember] = React.useState(
    init.adjustmentOrigByMember
  );
  const [reimbCustomMode, setReimbCustomMode] = React.useState(false);
  const [reimbNotes, setReimbNotes] = React.useState(init.reimbNotes);
  const [itemizedBill, setItemizedBill] = React.useState<ItemizedBillSpec>(
    init.itemizedBill
  );
  const [isPrivate, setIsPrivate] = React.useState(init.isPrivate);

  const [showCustomCat, setShowCustomCat] = React.useState(false);
  const [customCatLabel, setCustomCatLabel] = React.useState("");
  const [customCatSub, setCustomCatSub] = React.useState("");
  const [customCatIcon, setCustomCatIcon] = React.useState<CategoryIconKey>("sparkles");

  const [showExtras, setShowExtras] = React.useState(init.showExtras);
  const [receipt, setReceipt] = React.useState<ExpenseReceiptAttachment | undefined>(
    init.receipt
  );
  const [ocrDraft, setOcrDraft] = React.useState<ExtractedReceiptDraft | null>(null);
  const [ocrRawInput, setOcrRawInput] = React.useState("");
  const [ocrPanelOpen, setOcrPanelOpen] = React.useState(false);

  const cameraRef = React.useRef<HTMLInputElement>(null);
  const fileRef = React.useRef<HTMLInputElement>(null);

  const allCategories = React.useMemo(
    () => mergeTripCategories(EXPENSE_CATEGORIES, trip.customCategories),
    [trip.customCategories]
  );

  const origCurrencyCfg = CURRENCIES[originalCurrency] ?? CURRENCIES.INR;
  const stepMajor = origCurrencyCfg.minorDigits === 0 ? "1" : "0.01";
  const manualTotalOrigMinor = amountMajor
    ? toMinorUnits(amountMajor, originalCurrency)
    : 0;

  const itemizedCalc = React.useMemo(() => {
    if (splitMethod !== "itemized") return null;
    return calculateItemizedBill(
      itemizedBill,
      trip.members.map((m) => m.id)
    );
  }, [itemizedBill, splitMethod, trip.members]);

  const effectiveTotalOrigMinor =
    splitMethod === "itemized" && itemizedCalc && itemizedCalc.grandTotalMinor > 0
      ? itemizedCalc.grandTotalMinor
      : manualTotalOrigMinor;

  const payersInput = React.useMemo(() => {
    if (!multiPayer) {
      return [
        {
          memberId: singlePayerId || trip.members[0]?.id || "usr-self",
          paidOriginalMinor: effectiveTotalOrigMinor,
        },
      ];
    }
    return trip.members.map((m) => ({
      memberId: m.id,
      paidOriginalMinor: payerAmountsOrigMinor[m.id] ?? 0,
    }));
  }, [
    effectiveTotalOrigMinor,
    multiPayer,
    payerAmountsOrigMinor,
    singlePayerId,
    trip.members,
  ]);

  const splitCalc = React.useMemo(() => {
    const selfId =
      trip.members.find((m) => m.isSelf)?.id ??
      trip.members[0]?.id ??
      "usr-self";
    return calculateSplitAllocations({
      totalOriginalMinor: effectiveTotalOrigMinor,
      originalCurrency,
      baseCurrency: tripBaseCurrency,
      exchangeRate: exchangeRate > 0 ? exchangeRate : 1,
      splitMethod,
      payers: payersInput,
      participantIds: selectedIds,
      percentByMember,
      exactOriginalByMember:
        splitMethod === "exact" ? exactOrigByMember : undefined,
      sharesByMember: splitMethod === "shares" ? sharesByMember : undefined,
      adjustmentOriginalByMember:
        splitMethod === "adjustment" ? adjustmentOrigByMember : undefined,
      reimbursementExactOriginalByMember:
        splitMethod === "reimbursement" && reimbCustomMode
          ? exactOrigByMember
          : undefined,
      itemizedBill: splitMethod === "itemized" ? itemizedBill : undefined,
      personalOwnerId: selfId,
    });
  }, [
    adjustmentOrigByMember,
    effectiveTotalOrigMinor,
    exactOrigByMember,
    exchangeRate,
    itemizedBill,
    originalCurrency,
    payersInput,
    percentByMember,
    reimbCustomMode,
    selectedIds,
    sharesByMember,
    splitMethod,
    trip.members,
    tripBaseCurrency,
  ]);

  const visibleMembers = trip.members.filter(
    (m) =>
      m.status !== "left" ||
      selectedIds.includes(m.id) ||
      editingExpense?.paidById === m.id
  );

  const selectedDayObj =
    trip.days.find((d) => d.dayNumber === Number(dayNumber)) ?? trip.days[0];

  const handleCurrencyChange = (nextCur: CurrencyCode) => {
    setOriginalCurrency(nextCur);
    setExchangeRate(getDefaultExchangeRate(nextCur, tripBaseCurrency));
  };

  const handleToggleParticipant = (memberId: string, checked: boolean) => {
    setSelectedIds((prev) => {
      const next = checked
        ? Array.from(new Set([...prev, memberId]))
        : prev.filter((id) => id !== memberId);
      if (next.length > 0 && splitMethod === "percent") {
        const even = Math.floor(10000 / next.length);
        const upd: Record<string, number> = {};
        next.forEach((id, i) => {
          upd[id] = (i === 0 ? 10000 - even * (next.length - 1) : even) / 100;
        });
        setPercentByMember(upd);
      }
      return next;
    });
  };

  const handleMethodChange = (nextMethod: SplitMethod) => {
    setSplitMethod(nextMethod);
    const activeIds = visibleMembers
      .filter((m) => m.status !== "left")
      .map((m) => m.id);
    const fallbackIds =
      activeIds.length > 0 ? activeIds : visibleMembers.map((m) => m.id);

    if (nextMethod === "reimbursement") {
      const others = fallbackIds.filter((id) => id !== singlePayerId);
      if (others.length > 0) setSelectedIds(others);
    } else if (selectedIds.length === 0) {
      setSelectedIds(fallbackIds);
    }

    if (nextMethod === "itemized" && itemizedBill.items.length === 0) {
      setItemizedBill(createBlankItemizedSpec(fallbackIds));
    }
  };

  const handleCreateCustomCategory = () => {
    const created = onCreateCustomCategory({
      label: customCatLabel,
      iconKey: customCatIcon,
      defaultSub: customCatSub,
    });
    if (created) {
      setCategory(created.id);
      setSubCategory(created.defaultSub);
      setCustomCatLabel("");
      setCustomCatSub("");
      setShowCustomCat(false);
    }
  };

  const handleReceiptPick = async (
    e: React.ChangeEvent<HTMLInputElement>,
    source: "camera" | "gallery"
  ) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    try {
      const prep = await prepareReceiptAttachment(file);
      setReceipt({
        ...prep,
        source,
        verified: false,
      });
      setShowExtras(true);

      if (prep.mimeType.startsWith("image/")) {
        const scan = await tryScanReceiptImage(prep.dataUrl, originalCurrency);
        if (scan.supported && scan.draft && (scan.draft.rawText || scan.draft.totalMinor)) {
          setOcrDraft(scan.draft);
          setOcrRawInput(scan.draft.rawText);
          setOcrPanelOpen(true);
        }
      }
      toast.success("Receipt attached");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not attach receipt.");
    }
  };

  const handleParseManualOcr = () => {
    if (!ocrRawInput.trim()) return;
    setOcrDraft(parseReceiptText(ocrRawInput, originalCurrency, "Local receipt parser"));
    setOcrPanelOpen(true);
  };

  const applyVerifiedOcrDraft = () => {
    if (!ocrDraft) return;
    if (ocrDraft.merchant && !title.trim()) {
      setTitle(ocrDraft.merchant);
    }
    if (ocrDraft.dateISO) {
      setExpenseDate(ocrDraft.dateISO);
    }
    if (ocrDraft.totalMinor && ocrDraft.totalMinor > 0) {
      setAmountMajor(fromMinorUnits(ocrDraft.totalMinor, originalCurrency));
    }
    if (ocrDraft.items.length > 0) {
      const activeIds = visibleMembers
        .filter((m) => m.status !== "left")
        .map((m) => m.id);
      setItemizedBill({
        items: ocrDraft.items.map((it, idx) => ({
          id: `item-ocr-${Date.now()}-${idx}`,
          name: it.name,
          quantity: it.quantity,
          unitPriceMinor: it.unitPriceMinor,
          discountMinor: 0,
          assignedToIds: activeIds,
        })),
        taxMinor: ocrDraft.taxMinor ?? 0,
        tipMinor: ocrDraft.tipMinor ?? 0,
        serviceMinor: ocrDraft.serviceMinor ?? 0,
        deliveryMinor: 0,
        billDiscountMinor: ocrDraft.discountMinor ?? 0,
        extraDistribution: "proportional",
      });
      setSplitMethod("itemized");
    }
    setReceipt((prev) =>
      prev
        ? {
            ...prev,
            extractedMerchant: ocrDraft.merchant,
            extractedDate: ocrDraft.dateISO,
            extractedTotalMinor: ocrDraft.totalMinor,
            verified: true,
          }
        : undefined
    );
    setOcrPanelOpen(false);
    toast.success("Verified receipt fields applied");
  };

  const handleCopySplitPreview = async () => {
    const memberName = (id: string) =>
      trip.members.find((m) => m.id === id)?.name ?? "Traveler";
    const summaryLines = [
      `${title.trim() || "Expense preview"} — ${formatMinorMoney(splitCalc.totalOriginalMinor, originalCurrency)}`,
      `Method: ${splitMethod} · Paid by: ${splitCalc.payers
        .map((p) => `${memberName(p.memberId)} (${formatMinorMoney(p.paidMinor, tripBaseCurrency)})`)
        .join(", ")}`,
      `Shares: ${splitCalc.shares
        .filter((s) => s.included)
        .map((s) => `${memberName(s.memberId)}: ${formatMinorMoney(s.shareMinor, tripBaseCurrency)}`)
        .join(" · ")}`,
    ];
    try {
      await navigator.clipboard.writeText(summaryLines.join("\n"));
      toast.success("Copied member split preview");
    } catch {
      toast.error("Clipboard access denied");
    }
  };

  const canSave =
    Boolean(title.trim()) &&
    splitCalc.valid &&
    exchangeRate > 0 &&
    Number.isFinite(exchangeRate);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!canSave) return;
    const catMeta = allCategories.find((c) => c.id === category);

    onSave({
      id: editingExpense?.id,
      title: title.trim(),
      notes: notes.trim() || undefined,
      location: location.trim() || undefined,
      linkedStopId: linkedStopId || undefined,
      expenseAt: combineLocalIso(expenseDate, expenseTime),
      dayNumber: Number(dayNumber) || 1,
      category,
      subCategory: subCategory.trim() || catMeta?.defaultSub || "Expense",
      originalCurrency,
      originalAmountMinor: splitCalc.totalOriginalMinor,
      exchangeRate,
      baseCurrency: tripBaseCurrency,
      baseAmountMinor: splitCalc.totalBaseMinor,
      payers: splitCalc.payers,
      splitMethod,
      shares: splitCalc.shares,
      splitWithIds: splitCalc.splitWithIds,
      itemizedBill: splitMethod === "itemized" ? itemizedBill : undefined,
      isPersonal: splitMethod === "personal",
      isPrivate: splitMethod === "personal" ? isPrivate : false,
      isReimbursement: splitMethod === "reimbursement",
      reimbursementNotes:
        splitMethod === "reimbursement"
          ? reimbNotes.trim() || undefined
          : undefined,
      receipt: receipt ? { ...receipt, verified: true } : undefined,
      idempotencyKey: init.idempotencyKey,
    });
  };

  const allocatedOriginalTotal = Object.values(
    splitCalc.allocatedOriginalByMember
  ).reduce((a, b) => a + b, 0);

  return (
    <form onSubmit={handleSubmit} className="flex flex-col gap-4">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-12">
        <div className="sm:col-span-5">
          <Input
            label="What was it for?"
            placeholder="e.g. Stay booking, lunch, cab"
            value={title}
            onValueChange={setTitle}
            clearable
            required
          />
        </div>

        <div className="sm:col-span-4">
          <CurrencyInput
            label={
              splitMethod === "itemized"
                ? `Bill total (${origCurrencyCfg.symbol})`
                : `Amount (${origCurrencyCfg.symbol})`
            }
            currency={origCurrencyCfg.code}
            locale={origCurrencyCfg.locale}
            min={0.01}
            step={originalCurrency === "JPY" ? 50 : 1}
            disabled={splitMethod === "itemized"}
            value={
              splitMethod === "itemized"
                ? fromMinorUnits(effectiveTotalOrigMinor, originalCurrency)
                : amountMajor
            }
            onValueChange={setAmountMajor}
            placeholder="0"
            clearable={splitMethod !== "itemized"}
          />
        </div>

        <div className="sm:col-span-3">
          <Select
            label="Currency"
            value={originalCurrency}
            onValueChange={(v) => handleCurrencyChange(v as CurrencyCode)}
            options={Object.values(CURRENCIES).map((c) => ({
              value: c.code,
              label: `${c.code} (${c.symbol})`,
              description: c.label,
            }))}
          />
        </div>
      </div>

      {originalCurrency !== tripBaseCurrency && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-secondary/25 px-3 py-2 text-[12px]">
          <div className="flex items-center gap-2">
            <span className="font-medium text-foreground">
              Rate (1 {originalCurrency} → {tripBaseCurrency}):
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
          <span className="text-muted-foreground tabular-nums">
            Converted base:{" "}
            <strong className="text-foreground">
              {formatMinorMoney(splitCalc.totalBaseMinor, tripBaseCurrency)}
            </strong>
          </span>
        </div>
      )}

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-12 items-end">
        <div className="sm:col-span-7 flex items-end gap-1.5">
          <div className="min-w-0 flex-1">
            <Select
              label="Category"
              value={category}
              onValueChange={setCategory}
              options={allCategories.map((c) => ({
                value: c.id,
                label: c.label,
                description: c.defaultSub,
              }))}
            />
          </div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => setShowCustomCat((s) => !s)}
            title="Create custom category"
            icon={<Plus size={14} />}
          >
            Custom
          </Button>
        </div>

        <div className="sm:col-span-5">
          <Select
            label="Trip day"
            value={dayNumber}
            onValueChange={(v) => {
              setDayNumber(v);
              setLinkedStopId("");
            }}
            options={trip.days.map((d) => ({
              value: String(d.dayNumber),
              label: `Day ${d.dayNumber} · ${d.title}`,
            }))}
          />
        </div>
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-12 items-end">
        <div className="sm:col-span-7">
          <DatePicker
            label="Date"
            value={expenseDate}
            onValueChange={(next) => {
              if (next) setExpenseDate(next);
            }}
          />
        </div>
        <div className="sm:col-span-5">
          <TimePicker
            label="Time"
            value={expenseTime}
            onValueChange={(next) => {
              if (next) setExpenseTime(next);
            }}
            hour12
            minuteStep={1}
          />
        </div>
      </div>

      {showCustomCat && (
        <div className="flex flex-col gap-2.5 rounded-2xl border border-primary/25 bg-secondary/20 p-3">
          <div className="flex items-center justify-between">
            <span className="text-[12px] font-semibold text-primary">
              Create custom category
            </span>
            <button
              type="button"
              onClick={() => setShowCustomCat(false)}
              className="text-[11px] text-muted-foreground hover:text-foreground cursor-pointer"
            >
              Close
            </button>
          </div>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <Input
              size="sm"
              label="Category name"
              placeholder="e.g. Ferry & Boats"
              value={customCatLabel}
              onValueChange={setCustomCatLabel}
            />
            <Input
              size="sm"
              label="Default subtitle"
              placeholder="e.g. Island crossings"
              value={customCatSub}
              onValueChange={setCustomCatSub}
            />
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap gap-1">
              {CUSTOM_ICON_KEYS.map((ic) => (
                <button
                  key={ic.id}
                  type="button"
                  onClick={() => setCustomCatIcon(ic.id)}
                  title={ic.label}
                  className={cn(
                    "grid size-8 place-items-center rounded-lg border transition-colors cursor-pointer",
                    customCatIcon === ic.id
                      ? "border-primary bg-primary text-primary-foreground"
                      : "border-border bg-card text-foreground hover:border-primary/40"
                  )}
                >
                  {renderCategoryGlyph(ic.id, 14)}
                </button>
              ))}
            </div>
            <Button
              type="button"
              size="xs"
              variant="primary"
              disabled={!customCatLabel.trim()}
              onClick={handleCreateCustomCategory}
            >
              Add category
            </Button>
          </div>
        </div>
      )}

      <div className="rounded-2xl border border-border bg-card p-3.5 flex flex-col gap-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-[12.5px] font-semibold text-foreground">
            Paid by
          </span>
          {visibleMembers.length > 1 && splitMethod !== "personal" && (
            <SegmentedControl
              label="Payer mode"
              size="sm"
              value={multiPayer ? "multi" : "single"}
              onValueChange={(v) => {
                const isMulti = v === "multi";
                setMultiPayer(isMulti);
                if (isMulti && effectiveTotalOrigMinor > 0) {
                  setPayerAmountsOrigMinor((prev) => {
                    const hasAny = Object.values(prev).some((x) => x > 0);
                    if (hasAny) return prev;
                    return { [singlePayerId]: effectiveTotalOrigMinor };
                  });
                }
              }}
              options={[
                { value: "single", label: "One payer" },
                { value: "multi", label: "Multiple payers" },
              ]}
            />
          )}
        </div>

        {!multiPayer || visibleMembers.length <= 1 || splitMethod === "personal" ? (
          <Select
            label="Paid by"
            hideLabel
            value={singlePayerId}
            onValueChange={setSinglePayerId}
            options={visibleMembers.map((m) => ({
              value: m.id,
              label: m.isSelf ? `${m.name} (You)` : m.name,
            }))}
          />
        ) : (
          <div className="flex flex-col gap-2">
            {visibleMembers.map((m) => {
              const valMinor = payerAmountsOrigMinor[m.id] ?? 0;
              return (
                <div
                  key={m.id}
                  className="flex items-center justify-between gap-3 rounded-xl border border-border bg-background/70 px-3 py-1.5"
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <Avatar name={m.name} size="xs" />
                    <span className="truncate text-[12.5px] font-medium">
                      {m.isSelf ? `${m.name} (You)` : m.name}
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <span className="text-[11.5px] text-muted-foreground">
                      {origCurrencyCfg.symbol}
                    </span>
                    <input
                      type="number"
                      min="0"
                      step={stepMajor}
                      value={
                        valMinor > 0
                          ? fromMinorUnits(valMinor, originalCurrency)
                          : ""
                      }
                      placeholder="0"
                      onChange={(e) => {
                        const num = Number(e.target.value);
                        setPayerAmountsOrigMinor((prev) => ({
                          ...prev,
                          [m.id]:
                            Number.isFinite(num) && num >= 0
                              ? toMinorUnits(num, originalCurrency)
                              : 0,
                        }));
                      }}
                      className="h-7 w-24 rounded-lg border border-border bg-card px-2 text-right text-[12.5px] font-semibold tabular-nums outline-none focus:border-primary"
                    />
                    {splitCalc.payersRemainingOriginalMinor > 0 && (
                      <button
                        type="button"
                        onClick={() =>
                          setPayerAmountsOrigMinor((prev) => ({
                            ...prev,
                            [m.id]:
                              (prev[m.id] ?? 0) +
                              splitCalc.payersRemainingOriginalMinor,
                          }))
                        }
                        className="rounded-md bg-secondary px-1.5 py-0.5 text-[10.5px] font-semibold text-primary hover:bg-primary hover:text-primary-foreground cursor-pointer"
                      >
                        +Rest
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
            <div className="flex items-center justify-between text-[11px] tabular-nums pt-0.5">
              <span className="text-muted-foreground">
                Sum entered:{" "}
                <strong className="text-foreground">
                  {formatMinorMoney(splitCalc.payersOriginalSum, originalCurrency)}
                </strong>
              </span>
              {splitCalc.payersRemainingOriginalMinor !== 0 && (
                <span className="font-medium text-destructive">
                  {splitCalc.payersRemainingOriginalMinor > 0
                    ? `Short ${formatMinorMoney(splitCalc.payersRemainingOriginalMinor, originalCurrency)}`
                    : `Over ${formatMinorMoney(-splitCalc.payersRemainingOriginalMinor, originalCurrency)}`}
                </span>
              )}
            </div>
          </div>
        )}
      </div>

      <div className="flex flex-col gap-3 rounded-2xl border border-border bg-card p-3.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-[12.5px] font-semibold text-foreground">
            Split method
          </span>
          <div className="flex flex-wrap gap-1">
            {SPLIT_METHOD_TABS.map((tab) => {
              const active = splitMethod === tab.value;
              return (
                <button
                  key={tab.value}
                  type="button"
                  onClick={() => handleMethodChange(tab.value)}
                  className={cn(
                    "rounded-full px-2.5 py-1 text-[11.5px] font-medium transition-all cursor-pointer",
                    active
                      ? "bg-primary text-primary-foreground shadow-xs"
                      : "bg-muted/60 text-muted-foreground hover:bg-secondary hover:text-foreground"
                  )}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>
        </div>

        {splitMethod === "personal" ? (
          <div className="flex flex-col gap-3 rounded-xl border border-border bg-muted/25 p-3">
            <div className="flex items-center justify-between gap-3">
              <div>
                <div className="text-[12.5px] font-semibold text-foreground">
                  Personal expense (zero group impact)
                </div>
                <div className="text-[11.5px] text-muted-foreground">
                  Tracks spending under your personal ledger without owing or lending to anyone else.
                </div>
              </div>
              <Badge tone="neutral" size="sm">
                {formatMinorMoney(splitCalc.totalOriginalMinor, originalCurrency)}
              </Badge>
            </div>
            <Switch
              checked={isPrivate}
              onCheckedChange={setIsPrivate}
              label="Keep private (hide from other trip members & API responses)"
            />
          </div>
        ) : splitMethod === "itemized" ? (
          <ItemizedBillEditor
            spec={itemizedBill}
            onChange={setItemizedBill}
            members={visibleMembers}
            currency={originalCurrency}
          />
        ) : (
          <>
            {splitMethod === "reimbursement" && (
              <div className="flex flex-col gap-2 rounded-xl border border-primary/20 bg-secondary/20 p-3 text-[11.5px]">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-medium text-primary">
                    Payers paid on behalf of beneficiaries — payers&apos; own share is{" "}
                    {formatMinorMoney(0, originalCurrency)}.
                  </span>
                  <Checkbox
                    checked={reimbCustomMode}
                    onCheckedChange={setReimbCustomMode}
                    label="Custom amounts per beneficiary"
                  />
                </div>
                <Input
                  size="sm"
                  placeholder="Optional reimbursement note (e.g. Return flight ticket)"
                  value={reimbNotes}
                  onValueChange={setReimbNotes}
                />
              </div>
            )}

            <div className="flex flex-col gap-2">
              {visibleMembers.map((m) => {
                const checked = selectedIds.includes(m.id);
                const computedOrig =
                  splitCalc.allocatedOriginalByMember[m.id] ?? 0;

                return (
                  <div
                    key={m.id}
                    className={cn(
                      "flex flex-wrap items-center justify-between gap-2.5 rounded-xl border px-3 py-2 transition-colors",
                      checked
                        ? "border-border bg-background"
                        : "border-border/50 bg-muted/20 opacity-65"
                    )}
                  >
                    <div className="flex items-center gap-2.5 min-w-0 flex-1">
                      <Checkbox
                        checked={checked}
                        onCheckedChange={(on) => handleToggleParticipant(m.id, on)}
                        aria-label={`Include ${m.name}`}
                      />
                      <Avatar name={m.name} size="sm" />
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <span className="truncate text-[13px] font-medium text-foreground">
                            {m.isSelf ? `${m.name} (You)` : m.name}
                          </span>
                          {m.status === "left" && (
                            <Badge tone="neutral" size="sm">
                              Left
                            </Badge>
                          )}
                        </div>
                      </div>
                    </div>

                    {checked && (
                      <div className="flex items-center gap-2.5">
                        {splitMethod === "percent" && (
                          <label className="inline-flex items-center gap-1 text-[12px]">
                            <input
                              type="number"
                              min="0"
                              max="100"
                              step="0.5"
                              value={percentByMember[m.id] ?? 0}
                              onChange={(e) =>
                                setPercentByMember((prev) => ({
                                  ...prev,
                                  [m.id]: Math.max(0, Number(e.target.value) || 0),
                                }))
                              }
                              className="h-7 w-16 rounded-lg border border-border bg-card px-2 text-right font-semibold tabular-nums outline-none focus:border-primary"
                            />
                            <span className="text-muted-foreground">%</span>
                          </label>
                        )}

                        {(splitMethod === "exact" ||
                          (splitMethod === "reimbursement" && reimbCustomMode)) && (
                          <label className="inline-flex items-center gap-1 text-[12px]">
                            <span className="text-muted-foreground">
                              {origCurrencyCfg.symbol}
                            </span>
                            <input
                              type="number"
                              min="0"
                              step={stepMajor}
                              value={
                                exactOrigByMember[m.id] !== undefined &&
                                exactOrigByMember[m.id] > 0
                                  ? fromMinorUnits(
                                      exactOrigByMember[m.id],
                                      originalCurrency
                                    )
                                  : ""
                              }
                              placeholder="0"
                              onChange={(e) => {
                                const num = Number(e.target.value);
                                setExactOrigByMember((prev) => ({
                                  ...prev,
                                  [m.id]:
                                    Number.isFinite(num) && num >= 0
                                      ? toMinorUnits(num, originalCurrency)
                                      : 0,
                                }));
                              }}
                              className="h-7 w-24 rounded-lg border border-border bg-card px-2 text-right font-semibold tabular-nums outline-none focus:border-primary"
                            />
                          </label>
                        )}

                        {splitMethod === "shares" && (
                          <label className="inline-flex items-center gap-1 text-[12px]">
                            <input
                              type="number"
                              min="0"
                              step="0.5"
                              value={sharesByMember[m.id] ?? 0}
                              onChange={(e) =>
                                setSharesByMember((prev) => ({
                                  ...prev,
                                  [m.id]: Math.max(0, Number(e.target.value) || 0),
                                }))
                              }
                              className="h-7 w-16 rounded-lg border border-border bg-card px-2 text-right font-semibold tabular-nums outline-none focus:border-primary"
                            />
                            <span className="text-muted-foreground text-[11px]">
                              sh
                            </span>
                          </label>
                        )}

                        {splitMethod === "adjustment" && (
                          <label className="inline-flex items-center gap-1 text-[12px]">
                            <span className="text-[11px] text-muted-foreground">
                              +/- {origCurrencyCfg.symbol}
                            </span>
                            <input
                              type="number"
                              step={stepMajor}
                              value={
                                adjustmentOrigByMember[m.id] !== undefined &&
                                adjustmentOrigByMember[m.id] !== 0
                                  ? fromMinorUnits(
                                      adjustmentOrigByMember[m.id],
                                      originalCurrency
                                    )
                                  : ""
                              }
                              placeholder="0"
                              onChange={(e) => {
                                const num = Number(e.target.value);
                                setAdjustmentOrigByMember((prev) => ({
                                  ...prev,
                                  [m.id]: Number.isFinite(num)
                                    ? toMinorUnits(num, originalCurrency)
                                    : 0,
                                }));
                              }}
                              className="h-7 w-20 rounded-lg border border-border bg-card px-2 text-right font-semibold tabular-nums outline-none focus:border-primary"
                            />
                          </label>
                        )}

                        <div className="min-w-[82px] text-right tabular-nums">
                          <div className="text-[13px] font-semibold text-foreground">
                            {formatMinorMoney(computedOrig, originalCurrency)}
                          </div>
                          {originalCurrency !== tripBaseCurrency && (
                            <div className="text-[10.5px] text-muted-foreground">
                              {formatMinorMoney(
                                splitCalc.allocatedBaseByMember[m.id] ?? 0,
                                tripBaseCurrency
                              )}
                            </div>
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </>
        )}
      </div>

      <div className="flex flex-col gap-3 rounded-2xl border border-border bg-card p-3.5">
        <button
          type="button"
          onClick={() => setShowExtras((s) => !s)}
          className="flex items-center justify-between text-left text-[12.5px] font-semibold text-foreground cursor-pointer"
        >
          <span className="inline-flex items-center gap-2">
            <Receipt size={15} className="text-primary" />
            Location, linked itinerary stop, notes & receipt
            {receipt && (
              <Badge tone="primary" size="sm">
                Receipt attached
              </Badge>
            )}
          </span>
          <span className="text-[11.5px] font-medium text-primary">
            {showExtras ? "Hide" : "Add details"}
          </span>
        </button>

        {showExtras && (
          <div className="flex flex-col gap-3 pt-1">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <Input
                label="Location (optional)"
                placeholder="e.g. Old Town Bistro"
                value={location}
                onValueChange={setLocation}
              />
              <Select
                label={`Link Day ${dayNumber} activity (optional)`}
                value={linkedStopId || "__none__"}
                onValueChange={(v) => setLinkedStopId(v === "__none__" ? "" : v)}
                options={[
                  { value: "__none__", label: "No itinerary link" },
                  ...(selectedDayObj?.stops ?? []).map((stop) => ({
                    value: stop.id,
                    label: `${stop.time} · ${stop.title}`,
                    description: stop.location,
                  })),
                ]}
              />
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <Input
                label="Sub-category / merchant note"
                placeholder="e.g. Airport taxi"
                value={subCategory}
                onValueChange={setSubCategory}
              />
              <Input
                label="Notes / description"
                placeholder="Additional details for the crew"
                value={notes}
                onValueChange={setNotes}
              />
            </div>

            <div className="flex flex-col gap-2 rounded-xl border border-dashed border-border bg-muted/25 p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-[12px] font-medium text-foreground">
                  Receipt attachment (Camera, Gallery, or File)
                </span>
                <div className="flex flex-wrap items-center gap-1.5">
                  <input
                    ref={cameraRef}
                    type="file"
                    accept="image/*"
                    capture="environment"
                    onChange={(e) => void handleReceiptPick(e, "camera")}
                    className="sr-only"
                  />
                  <input
                    ref={fileRef}
                    type="file"
                    accept="image/*,application/pdf"
                    onChange={(e) => void handleReceiptPick(e, "gallery")}
                    className="sr-only"
                  />
                  <Button
                    type="button"
                    size="xs"
                    variant="outline"
                    icon={<Camera size={12} />}
                    onClick={() => cameraRef.current?.click()}
                  >
                    Camera
                  </Button>
                  <Button
                    type="button"
                    size="xs"
                    variant="outline"
                    icon={<ImagePlus size={12} />}
                    onClick={() => fileRef.current?.click()}
                  >
                    Gallery / File
                  </Button>
                  <Button
                    type="button"
                    size="xs"
                    variant="ghost"
                    icon={<ScanText size={12} />}
                    onClick={() => setOcrPanelOpen((p) => !p)}
                  >
                    {isLocalReceiptOcrSupported() ? "Receipt OCR" : "Parse receipt text"}
                  </Button>
                </div>
              </div>

              {receipt && (
                <div className="flex items-center justify-between gap-3 rounded-xl border border-border bg-card p-2">
                  <div className="flex items-center gap-2.5 min-w-0">
                    {receipt.mimeType.startsWith("image/") ? (
                      <img
                        src={receipt.dataUrl}
                        alt={receipt.name}
                        className="size-10 rounded-lg object-cover border border-border shrink-0"
                      />
                    ) : (
                      <FileText size={20} className="text-primary shrink-0" />
                    )}
                    <div className="min-w-0">
                      <div className="truncate text-[12px] font-medium text-foreground">
                        {receipt.name}
                      </div>
                      <div className="text-[10.5px] text-muted-foreground">
                        {receipt.verified
                          ? "Reviewed & verified"
                          : "Attached (unscanned or unverified)"}
                      </div>
                    </div>
                  </div>
                  <Button
                    type="button"
                    size="icon"
                    variant="ghost"
                    aria-label="Remove receipt"
                    icon={<Trash2 size={13} />}
                    onClick={() => setReceipt(undefined)}
                  />
                </div>
              )}

              {ocrPanelOpen && (
                <div className="flex flex-col gap-2 rounded-xl border border-primary/25 bg-card p-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 text-[11.5px] font-semibold text-primary">
                      <Sparkles size={13} />
                      {ocrDraft?.engineLabel ?? "Local receipt text parser (review required)"}
                    </span>
                    <span className="text-[10.5px] text-muted-foreground">
                      Never auto-saves without review
                    </span>
                  </div>
                  <textarea
                    rows={3}
                    value={ocrRawInput}
                    onChange={(e) => setOcrRawInput(e.target.value)}
                    placeholder={
                      "Paste receipt text or bill lines here, e.g.:\nCafe Zanzibar\n2 x Coffee 360\nTax 32\nTotal 392"
                    }
                    className="w-full rounded-xl border border-border bg-background p-2 text-[11.5px] outline-none focus:border-primary"
                  />
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <Button
                      type="button"
                      size="xs"
                      variant="outline"
                      onClick={handleParseManualOcr}
                    >
                      Extract lines
                    </Button>
                    {ocrDraft && (
                      <Button
                        type="button"
                        size="xs"
                        variant="primary"
                        onClick={applyVerifiedOcrDraft}
                      >
                        Apply verified extraction
                      </Button>
                    )}
                  </div>
                  {ocrDraft && (
                    <div className="rounded-lg bg-muted/40 px-2.5 py-2 text-[11px] text-muted-foreground">
                      Detected:{" "}
                      <strong className="text-foreground">
                        {ocrDraft.merchant || "Merchant N/A"}
                      </strong>{" "}
                      · {ocrDraft.items.length} line item(s) · Total{" "}
                      {ocrDraft.totalMinor
                        ? formatMinorMoney(ocrDraft.totalMinor, originalCurrency)
                        : "N/A"}
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Sticky Bottom Summary Bar */}
      <div className="sticky bottom-0 z-10 -mx-6 -mb-2 mt-1 flex flex-col gap-3 border-t border-border bg-background/95 px-6 py-3.5 backdrop-blur-md">
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-muted/40 px-3 py-2 text-[11.5px] tabular-nums">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
            <span>
              Total:{" "}
              <strong className="text-foreground">
                {formatMinorMoney(splitCalc.totalOriginalMinor, originalCurrency)}
              </strong>
              {originalCurrency !== tripBaseCurrency && (
                <span className="text-muted-foreground">
                  {" "}
                  (≈ {formatMinorMoney(splitCalc.totalBaseMinor, tripBaseCurrency)})
                </span>
              )}
            </span>
            <span>
              Allocated:{" "}
              <strong className="text-foreground">
                {formatMinorMoney(allocatedOriginalTotal, originalCurrency)}
              </strong>
            </span>
            <span>
              Remaining:{" "}
              <strong
                className={cn(
                  splitCalc.remainingOriginalMinor === 0
                    ? "text-primary"
                    : "text-destructive"
                )}
              >
                {splitMethod === "percent" && splitCalc.remainingPercentBps !== undefined
                  ? `${(splitCalc.remainingPercentBps / 100).toFixed(2).replace(/\.00$/, "")}%`
                  : formatMinorMoney(
                      splitCalc.remainingOriginalMinor,
                      originalCurrency
                    )}
              </strong>
            </span>
          </div>

          {splitCalc.valid && title.trim() ? (
            <Badge tone="success" size="sm" icon={<CheckCircle2 size={11} />}>
              Balanced · Ready to save
            </Badge>
          ) : (
            <span className="text-[11px] font-medium text-destructive">
              {!title.trim() ? "Enter expense title" : splitCalc.error}
            </span>
          )}
        </div>

        <div className="flex items-center justify-between gap-2">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            icon={<Copy size={13} />}
            onClick={() => void handleCopySplitPreview()}
          >
            Share split preview
          </Button>

          <div className="flex items-center gap-2">
            <Button type="button" variant="ghost" onClick={onCancel}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" disabled={!canSave}>
              {editingExpense ? "Save changes" : "Save expense"}
            </Button>
          </div>
        </div>
      </div>
    </form>
  );
}
