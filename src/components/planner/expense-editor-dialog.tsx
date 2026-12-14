import * as React from "react";
import {
  Banknote,
  BarChart2,
  Bookmark,
  Camera,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Copy,
  Equal,
  FileText,
  Hash,
  ImagePlus,
  Minus,
  Percent,
  Plus,
  PlusCircle,
  Receipt,
  ScanText,
  Sliders,
  Sparkles,
  Trash2,
  User,
  Users,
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
import { Sheet } from "@/components/sheet";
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
  getSelfExpenseDeltaMinor,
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
  SavedSplitPreset,
  SplitMethod,
  Trip,
  TripExpense,
} from "@/types/trip";

const SPLIT_METHOD_META: {
  value: SplitMethod;
  label: string;
  shortDesc: string;
  icon: React.ReactNode;
}[] = [
  {
    value: "equal",
    label: "Equal",
    shortDesc: "Divide evenly across selected people (=).",
    icon: <Equal size={13} />,
  },
  {
    value: "exact",
    label: "Exact",
    shortDesc: "Enter exact amounts owed by each person.",
    icon: <Hash size={13} />,
  },
  {
    value: "percent",
    label: "Percent",
    shortDesc: "Assign percentages summing to 100%.",
    icon: <Percent size={13} />,
  },
  {
    value: "shares",
    label: "Shares",
    shortDesc: "Weight portions by shares (e.g. 2× vs 1×).",
    icon: <BarChart2 size={13} />,
  },
  {
    value: "adjustment",
    label: "Adjust",
    shortDesc: "Add +/− extras first, then split pool equally.",
    icon: <Sliders size={13} />,
  },
  {
    value: "reimbursement",
    label: "Reimburse",
    shortDesc: "Paid 100% on behalf of selected beneficiaries.",
    icon: <Banknote size={13} />,
  },
  {
    value: "itemized",
    label: "Itemized",
    shortDesc: "Assign individual bill lines, tax & tips.",
    icon: <Receipt size={13} />,
  },
  {
    value: "personal",
    label: "Personal",
    shortDesc: "Personal expense with zero group balance impact.",
    icon: <User size={13} />,
  },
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

function useIsMobileViewport(): boolean {
  const [mobile, setMobile] = React.useState(() =>
    typeof window !== "undefined" ? window.innerWidth < 640 : false
  );
  React.useEffect(() => {
    const mq = window.matchMedia("(max-width: 639px)");
    const update = () => setMobile(mq.matches);
    update();
    mq.addEventListener("change", update);
    return () => mq.removeEventListener("change", update);
  }, []);
  return mobile;
}

function ResponsiveSubModal({
  open,
  onOpenChange,
  title,
  description,
  size = "md",
  children,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: React.ReactNode;
  description?: React.ReactNode;
  size?: "sm" | "md" | "lg";
  children: React.ReactNode;
}) {
  const mobile = useIsMobileViewport();
  if (mobile) {
    return (
      <Sheet
        open={open}
        onOpenChange={onOpenChange}
        side="bottom"
        title={title}
        description={description}
      >
        {children}
      </Sheet>
    );
  }
  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={title}
      description={description}
      size={size}
    >
      {children}
    </Dialog>
  );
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
    payers.forEach((p, idx) => {
      if (idx === payers.length - 1 && payers.length > 1) {
        const assigned = Object.values(payerOrigMap).reduce((a, b) => a + b, 0);
        payerOrigMap[p.memberId] = Math.max(0, origMinor - assigned);
      } else {
        payerOrigMap[p.memberId] = Math.round((origMinor * p.paidMinor) / baseTotal);
      }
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

    // Detect unequal custom reimbursement when reloading an edited reimbursement
    const reimbShareVals = (norm.shares ?? [])
      .filter((s) => s.included)
      .map((s) => s.shareMinor);
    const hasUnequalReimb =
      norm.splitMethod === "reimbursement" &&
      reimbShareVals.length > 1 &&
      new Set(reimbShareVals).size > 1 &&
      Math.max(...reimbShareVals) - Math.min(...reimbShareVals) > 1;

    const editDt = norm.expenseAt ? new Date(norm.expenseAt) : new Date();
    const safeEditDt = Number.isNaN(editDt.getTime()) ? new Date() : editDt;

    return {
      title: norm.title,
      originalCurrency: origCur,
      exchangeRate: norm.exchangeRate ?? 1,
      rateSource: norm.rateSource ?? ("manual" as const),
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
      reimbCustomMode: hasUnequalReimb,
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
    rateSource: "static_estimate" as const,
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
    reimbCustomMode: false,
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
    saveSplitPreset,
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
      description={`Split across ${activeTrip.name} (${activeTrip.members.filter((m) => m.status !== "left").length} active members)`}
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
          onSavePreset={saveSplitPreset}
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
  onSavePreset,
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
  onSavePreset: (preset: SavedSplitPreset) => void;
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
  const [rateSource, setRateSource] = React.useState<"static_estimate" | "manual" | "cached">(
    init.rateSource
  );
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
  const [reimbCustomMode, setReimbCustomMode] = React.useState(init.reimbCustomMode);
  const [reimbNotes, setReimbNotes] = React.useState(init.reimbNotes);
  const [itemizedBill, setItemizedBill] = React.useState<ItemizedBillSpec>(
    init.itemizedBill
  );
  const [isPrivate, setIsPrivate] = React.useState(init.isPrivate);

  const [payerPickerOpen, setPayerPickerOpen] = React.useState(false);
  const [splitPickerOpen, setSplitPickerOpen] = React.useState(false);
  const [pendingMethodSwitch, setPendingMethodSwitch] = React.useState<SplitMethod | null>(null);
  const [conflictDismissed, setConflictDismissed] = React.useState(false);
  const [openedVersion, setOpenedVersion] = React.useState(
    () => editingExpense?.version ?? 1
  );
  const [presetNameInput, setPresetNameInput] = React.useState("");
  const [showPresetForm, setShowPresetForm] = React.useState(false);

  const [showCustomCat, setShowCustomCat] = React.useState(false);
  const [customCatLabel, setCustomCatLabel] = React.useState("");
  const [customCatSub, setCustomCatSub] = React.useState("");
  const [customCatIcon, setCustomCatIcon] = React.useState<CategoryIconKey>("sparkles");

  const [showExtras, setShowExtras] = React.useState(
    init.showExtras || Boolean(editingExpense)
  );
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

  const selfMember =
    trip.members.find((m) => m.isSelf) ?? trip.members[0];
  const selfId = selfMember?.id ?? "usr-self";

  const splitCalc = React.useMemo(() => {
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
    selfId,
    sharesByMember,
    splitMethod,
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
    setRateSource("static_estimate");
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

  const applySplitMethod = (nextMethod: SplitMethod) => {
    setSplitMethod(nextMethod);
    setPendingMethodSwitch(null);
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

  const hasCustomAllocationToLose = (current: SplitMethod): boolean => {
    if (current === "exact") {
      return Object.values(exactOrigByMember).some((v) => v > 0);
    }
    if (current === "percent" && selectedIds.length > 0) {
      const even = 100 / selectedIds.length;
      return selectedIds.some(
        (id) => Math.abs((percentByMember[id] ?? 0) - even) > 0.5
      );
    }
    if (current === "itemized") {
      return itemizedBill.items.some((it) => it.name.trim().length > 0 && it.unitPriceMinor > 0);
    }
    return false;
  };

  const handleMethodChange = (nextMethod: SplitMethod) => {
    if (nextMethod === splitMethod) return;
    if (hasCustomAllocationToLose(splitMethod)) {
      setPendingMethodSwitch(nextMethod);
      return;
    }
    applySplitMethod(nextMethod);
  };

  const handleResetEqualPercent = () => {
    if (selectedIds.length === 0) return;
    const even = Math.floor(10000 / selectedIds.length);
    const upd: Record<string, number> = {};
    selectedIds.forEach((id, idx) => {
      upd[id] = (idx === 0 ? 10000 - even * (selectedIds.length - 1) : even) / 100;
    });
    setPercentByMember(upd);
  };

  const handleResetSplit = () => {
    const activeIds = visibleMembers.filter((m) => m.status !== "left").map((m) => m.id);
    const ids = activeIds.length > 0 ? activeIds : visibleMembers.map((m) => m.id);
    setSelectedIds(ids);
    const even = ids.length > 0 ? Math.floor(10000 / ids.length) : 0;
    const pctUpd: Record<string, number> = {};
    const shUpd: Record<string, number> = {};
    ids.forEach((id, i) => {
      pctUpd[id] = (i === 0 ? 10000 - even * (ids.length - 1) : even) / 100;
      shUpd[id] = 1;
    });
    setPercentByMember(pctUpd);
    setSharesByMember(shUpd);
    setExactOrigByMember({});
    setAdjustmentOrigByMember({});
    setReimbCustomMode(false);
    toast("Reset split allocations");
  };

  const handleSplitPayersEqually = () => {
    if (effectiveTotalOrigMinor <= 0 || visibleMembers.length === 0) return;
    const even = Math.floor(effectiveTotalOrigMinor / visibleMembers.length);
    const rem = effectiveTotalOrigMinor - even * visibleMembers.length;
    const nextMap: Record<string, number> = {};
    visibleMembers.forEach((m, i) => {
      nextMap[m.id] = even + (i === 0 ? rem : 0);
    });
    setPayerAmountsOrigMinor(nextMap);
  };

  const applySavedPreset = (p: SavedSplitPreset) => {
    setSplitMethod(p.splitMethod);
    const validSet = new Set(visibleMembers.map((m) => m.id));
    const filtered = p.participantIds.filter((id) => validSet.has(id));
    if (filtered.length > 0) setSelectedIds(filtered);
    if (p.percentByMember) setPercentByMember(p.percentByMember);
    if (p.sharesByMember) setSharesByMember(p.sharesByMember);
    toast.success(`Applied preset “${p.name}”`);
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
        hasDataUrl: true,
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
      rateSource: originalCurrency === tripBaseCurrency ? "manual" : rateSource,
      rateTimestamp: new Date().toISOString(),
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

  const singlePayerMember = trip.members.find((m) => m.id === singlePayerId);
  const payerButtonText = multiPayer
    ? `${Object.values(payerAmountsOrigMinor).filter((v) => v > 0).length || 0} payers`
    : singlePayerMember?.isSelf
      ? "you"
      : singlePayerMember?.name ?? "Select";

  const splitSummaryText = (() => {
    if (splitMethod === "personal") {
      return isPrivate ? "personal (private)" : "personal";
    }
    if (splitMethod === "equal") return "equally";
    if (splitMethod === "percent") return "by percentages";
    if (splitMethod === "exact") return "by exact amounts";
    if (splitMethod === "shares") return "by shares";
    if (splitMethod === "adjustment") return "with adjustments";
    if (splitMethod === "reimbursement") return "as reimbursement";
    return "by itemized lines";
  })();

  const perPersonHint = (() => {
    if (effectiveTotalOrigMinor <= 0) return "";
    if (splitMethod === "equal" && selectedIds.length > 0) {
      return `${formatMinorMoney(Math.round(effectiveTotalOrigMinor / selectedIds.length), originalCurrency)}/person (${selectedIds.length} ${selectedIds.length === 1 ? "person" : "people"})`;
    }
    if (splitMethod === "personal") return "Zero impact on group balances";
    return `${splitCalc.splitWithIds.length} participant(s) included`;
  })();

  const editPreviousShareMinor = editingExpense
    ? getSelfExpenseDeltaMinor(editingExpense, selfId, tripBaseCurrency).shareMinor
    : 0;
  const currentSelfShareMinor = splitCalc.allocatedBaseByMember[selfId] ?? 0;
  const editShareDiffMinor = currentSelfShareMinor - editPreviousShareMinor;

  const allocatedOriginalTotal = Object.values(
    splitCalc.allocatedOriginalByMember
  ).reduce((a, b) => a + b, 0);

  const methodMeta =
    SPLIT_METHOD_META.find((m) => m.value === splitMethod) ?? SPLIT_METHOD_META[0];

  const remainingPctValue =
    splitCalc.remainingPercentBps !== undefined
      ? splitCalc.remainingPercentBps / 100
      : 0;

  const liveRemoteExpense = editingExpense
    ? trip.expenses.find((e) => e.id === editingExpense.id)
    : undefined;
  const hasVersionConflict = Boolean(
    editingExpense &&
      !conflictDismissed &&
      liveRemoteExpense &&
      (liveRemoteExpense.version ?? 1) > openedVersion
  );

  const handleReloadLatestVersion = () => {
    if (!liveRemoteExpense) return;
    const latest = computeInitialState(trip, liveRemoteExpense, null);
    setTitle(latest.title);
    setOriginalCurrency(latest.originalCurrency);
    setExchangeRate(latest.exchangeRate);
    setRateSource(latest.rateSource);
    setAmountMajor(latest.amountMajor);
    setCategory(latest.category);
    setSubCategory(latest.subCategory);
    setDayNumber(latest.dayNumber);
    setExpenseDate(latest.expenseDate);
    setExpenseTime(latest.expenseTime);
    setLinkedStopId(latest.linkedStopId);
    setLocation(latest.location);
    setNotes(latest.notes);
    setMultiPayer(latest.multiPayer);
    setSinglePayerId(latest.singlePayerId);
    setPayerAmountsOrigMinor(latest.payerAmountsOrigMinor);
    setSplitMethod(latest.splitMethod);
    setSelectedIds(latest.selectedIds);
    setPercentByMember(latest.percentByMember);
    setExactOrigByMember(latest.exactOrigByMember);
    setSharesByMember(latest.sharesByMember);
    setAdjustmentOrigByMember(latest.adjustmentOrigByMember);
    setReimbCustomMode(latest.reimbCustomMode);
    setReimbNotes(latest.reimbNotes);
    setItemizedBill(latest.itemizedBill);
    setIsPrivate(latest.isPrivate);
    setReceipt(latest.receipt);
    setOpenedVersion(liveRemoteExpense.version ?? 1);
    setConflictDismissed(false);
    toast.success("Loaded latest expense version");
  };

  const adjustmentSumOrig = selectedIds.reduce(
    (sum, id) => sum + (adjustmentOrigByMember[id] ?? 0),
    0
  );
  const adjustmentCommonPoolOrig = Math.max(
    0,
    splitCalc.totalOriginalMinor - adjustmentSumOrig
  );
  const adjustmentBaseEqualOrig =
    selectedIds.length > 0
      ? Math.round(adjustmentCommonPoolOrig / selectedIds.length)
      : 0;

  return (
    <form onSubmit={handleSubmit} className="flex flex-col gap-4">
      {hasVersionConflict && liveRemoteExpense && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-500/40 bg-amber-50/90 px-3 py-2 text-[12px] text-amber-950">
          <span>
            Another trip member updated this expense to v{liveRemoteExpense.version ?? 1}. Reload before saving to avoid a conflict.
          </span>
          <div className="flex items-center gap-1.5">
            <Button
              type="button"
              size="xs"
              variant="outline"
              onClick={handleReloadLatestVersion}
            >
              Reload latest
            </Button>
            <Button
              type="button"
              size="xs"
              variant="ghost"
              onClick={() => setConflictDismissed(true)}
            >
              Keep mine
            </Button>
          </div>
        </div>
      )}
      {/* 1. Primary Quick-Add Section */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-12">
        <div className="sm:col-span-5">
          <Input
            label="Description"
            placeholder="e.g. Stay booking, lunch, cab"
            value={title}
            onValueChange={setTitle}
            clearable
            required
            autoFocus={!editingExpense}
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
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-medium text-foreground">
              Rate (1 {originalCurrency} → {tripBaseCurrency}):
            </span>
            <input
              type="number"
              min="0.0001"
              step="0.0001"
              value={exchangeRate}
              onChange={(e) => {
                setExchangeRate(Number(e.target.value) || 0);
                setRateSource("manual");
              }}
              className="h-7 w-24 rounded-lg border border-[var(--border-field)] bg-[var(--surface-field)] px-2 font-mono text-[12px] tabular-nums outline-none focus:border-primary"
            />
            <Badge tone="neutral" size="sm">
              {rateSource === "manual" ? "Custom FX" : "Static estimate"}
            </Badge>
          </div>
          <span className="text-muted-foreground tabular-nums">
            Converted base:{" "}
            <strong className="text-foreground">
              {formatMinorMoney(splitCalc.totalBaseMinor, tripBaseCurrency)}
            </strong>
          </span>
        </div>
      )}

      {/* 2. Splitwise Natural-Language Pill Bar */}
      <div className="rounded-2xl border border-border bg-secondary/35 p-3.5 flex flex-col gap-2.5">
        <div className="flex flex-wrap items-center gap-1.5 text-[13.5px] leading-relaxed text-foreground">
          <span>Paid by</span>
          <button
            type="button"
            onClick={() => setPayerPickerOpen(true)}
            className="inline-flex items-center gap-1.5 rounded-full border border-primary/35 bg-card px-3 py-0.5 font-semibold text-primary shadow-2xs transition-colors hover:bg-primary hover:text-primary-foreground cursor-pointer"
          >
            <Users size={12} />
            {payerButtonText}
          </button>
          <span>and split</span>
          <button
            type="button"
            onClick={() => setSplitPickerOpen(true)}
            className="inline-flex items-center gap-1.5 rounded-full border border-primary/35 bg-card px-3 py-0.5 font-semibold text-primary shadow-2xs transition-colors hover:bg-primary hover:text-primary-foreground cursor-pointer"
          >
            {methodMeta.icon}
            {splitSummaryText}
          </button>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 text-[11.5px] text-muted-foreground">
          <span className="tabular-nums">
            {perPersonHint || `Default: everyone in ${trip.name}`}
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setPayerPickerOpen(true)}
              className="font-medium text-primary hover:underline cursor-pointer"
            >
              Change payer(s)
            </button>
            <span>·</span>
            <button
              type="button"
              onClick={() => setSplitPickerOpen(true)}
              className="font-medium text-primary hover:underline cursor-pointer"
            >
              Customize split ({methodMeta.label})
            </button>
          </div>
        </div>

        {/* Live participant share badges preview */}
        {effectiveTotalOrigMinor > 0 && splitCalc.shares.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5 border-t border-border/60 pt-2">
            {splitCalc.shares
              .filter((s) => s.included)
              .map((s) => {
                const m = trip.members.find((mem) => mem.id === s.memberId);
                const origAmt = splitCalc.allocatedOriginalByMember[s.memberId] ?? 0;
                return (
                  <span
                    key={s.memberId}
                    className="inline-flex items-center gap-1 rounded-full border border-border bg-card px-2 py-0.5 text-[11px] tabular-nums"
                  >
                    <span className="font-medium text-foreground">
                      {m?.isSelf ? "You" : m?.name.split(" ")[0] ?? "Member"}
                    </span>
                    <span className="text-muted-foreground">
                      {formatMinorMoney(origAmt, originalCurrency)}
                    </span>
                  </span>
                );
              })}
          </div>
        )}

        {/* Saved split presets row */}
        {(trip.savedSplitPresets ?? []).length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5 border-t border-border/60 pt-2 text-[11px]">
            <span className="text-muted-foreground inline-flex items-center gap-1">
              <Bookmark size={11} /> Presets:
            </span>
            {trip.savedSplitPresets!.map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => applySavedPreset(p)}
                className="rounded-full border border-border bg-card px-2 py-0.5 font-medium text-foreground hover:border-primary/40 hover:text-primary cursor-pointer"
              >
                {p.name}
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Edit impact delta preview when modifying existing expense */}
      {editingExpense && editShareDiffMinor !== 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-card px-3.5 py-2 text-[12px] tabular-nums">
          <span className="text-muted-foreground">
            Your previous share:{" "}
            <strong className="text-foreground">
              {formatMinorMoney(editPreviousShareMinor, tripBaseCurrency)}
            </strong>{" "}
            → New:{" "}
            <strong className="text-foreground">
              {formatMinorMoney(currentSelfShareMinor, tripBaseCurrency)}
            </strong>
          </span>
          <span
            className={cn(
              "font-semibold",
              editShareDiffMinor > 0 ? "text-[#C0362C]" : "text-[#16794F]"
            )}
          >
            {formatMinorMoney(editShareDiffMinor, tripBaseCurrency, { signed: true })}
          </span>
        </div>
      )}

      {/* 3. Progressive Disclosure Optional Fields */}
      <div className="flex flex-col gap-3 rounded-2xl border border-border bg-card p-3.5">
        <button
          type="button"
          onClick={() => setShowExtras((s) => !s)}
          className="flex items-center justify-between text-left text-[12.5px] font-semibold text-foreground cursor-pointer"
        >
          <span className="inline-flex flex-wrap items-center gap-2">
            <Receipt size={15} className="text-primary" />
            Category, date & time, location, itinerary & receipt
            {receipt && (
              <Badge tone="primary" size="sm">
                Receipt attached
              </Badge>
            )}
          </span>
          <span className="inline-flex items-center gap-1 text-[11.5px] font-medium text-primary shrink-0">
            {showExtras ? "Hide details" : "More options"}
            {showExtras ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
          </span>
        </button>

        <div className="trekko-collapse" data-open={showExtras} inert={!showExtras || undefined}>
          <div>
          <div className="flex flex-col gap-3 pt-1">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-12 items-end">
              <div className="sm:col-span-7 flex items-end gap-1.5">
                <div className="min-w-0 flex-1">
                  <Select
                    label="Category"
                    mobileDrawer
                    value={category}
                    onValueChange={setCategory}
                    options={allCategories.map((c) => ({
                      value: c.id,
                      label: c.label,
                      description: c.defaultSub,
                      icon: (
                        <span className="flex size-7 items-center justify-center rounded-lg bg-secondary text-primary">
                          {renderCategoryGlyph(c.iconKey, 15)}
                        </span>
                      ),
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

            <div className="trekko-collapse" data-open={showCustomCat} inert={!showCustomCat || undefined}>
              <div>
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
                    {receipt.mimeType.startsWith("image/") && receipt.dataUrl ? (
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
                        {receipt.verified ? "Reviewed & verified" : "Attached (review recommended)"}
                      </div>
                    </div>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    <Button
                      type="button"
                      size="xs"
                      variant="outline"
                      onClick={() => fileRef.current?.click()}
                    >
                      Replace
                    </Button>
                    <Button
                      type="button"
                      size="icon"
                      variant="ghost"
                      aria-label="Remove receipt"
                      icon={<Trash2 size={13} />}
                      onClick={() => setReceipt(undefined)}
                    />
                  </div>
                </div>
              )}

              <div className="trekko-collapse" data-open={ocrPanelOpen} inert={!ocrPanelOpen || undefined}>
                <div>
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
                    className="w-full rounded-xl border border-[var(--border-field)] bg-[var(--surface-field)] p-2 text-[11.5px] outline-none focus:border-primary"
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
                </div>
              </div>
            </div>
          </div>
          </div>
        </div>
      </div>

      {/* 4. Sticky Bottom Summary & Primary Save Action */}
      <div className="sticky bottom-0 z-20 -mx-6 -mb-2 mt-1 flex flex-col gap-3 border-t border-border bg-[color-mix(in_oklab,var(--surface-dialog)_96%,transparent)] px-6 py-3.5 backdrop-blur-md">
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-muted/40 px-3 py-2 text-[11.5px] tabular-nums">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
            <span>
              Total:{" "}
              <strong className="text-foreground">
                {formatMinorMoney(splitCalc.totalOriginalMinor, originalCurrency)}
              </strong>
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
                  ? `${remainingPctValue.toFixed(2).replace(/\.00$/, "")}%`
                  : formatMinorMoney(
                      splitCalc.remainingOriginalMinor,
                      originalCurrency
                    )}
              </strong>
            </span>
          </div>

          {splitCalc.valid && title.trim() ? (
            <Badge tone="success" size="sm" icon={<CheckCircle2 size={11} />}>
              Balanced · Ready
            </Badge>
          ) : (
            <span className="text-[11px] font-medium text-destructive">
              {!title.trim() ? "Enter description" : splitCalc.error}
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
            Copy preview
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

      {/* DEDICATED PAYER SELECTION SUB-MODAL / BOTTOM SHEET */}
      <ResponsiveSubModal
        open={payerPickerOpen}
        onOpenChange={setPayerPickerOpen}
        title="Choose who paid"
        description="A payer does not need to participate in the split."
        size="md"
      >
        <div className="flex flex-col gap-4">
          {visibleMembers.length > 1 && splitMethod !== "personal" && (
            <SegmentedControl
              label="Payer contribution mode"
              size="sm"
              value={multiPayer ? "multi" : "single"}
              onValueChange={(v) => {
                const isMulti = v === "multi";
                setMultiPayer(isMulti);
                if (isMulti && effectiveTotalOrigMinor > 0) {
                  setPayerAmountsOrigMinor((prev) => {
                    const hasAny = Object.values(prev).some((x) => x > 0);
                    return hasAny ? prev : { [singlePayerId]: effectiveTotalOrigMinor };
                  });
                }
              }}
              options={[
                { value: "single", label: "Single payer" },
                { value: "multi", label: "Multiple people paid" },
              ]}
            />
          )}

          {!multiPayer || visibleMembers.length <= 1 || splitMethod === "personal" ? (
            <div className="flex flex-col gap-2">
              {visibleMembers.map((m) => {
                const active = singlePayerId === m.id;
                return (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => {
                      setSinglePayerId(m.id);
                      setPayerPickerOpen(false);
                    }}
                    className={cn(
                      "flex items-center justify-between gap-3 rounded-xl border px-3.5 py-2.5 text-left transition-colors cursor-pointer",
                      active
                        ? "border-primary bg-secondary/40"
                        : "border-border bg-card hover:bg-muted/40"
                    )}
                  >
                    <div className="flex items-center gap-2.5">
                      <Avatar name={m.name} size="sm" />
                      <span className="text-[13.5px] font-semibold text-foreground">
                        {m.isSelf ? `${m.name} (You)` : m.name}
                      </span>
                    </div>
                    {active && (
                      <Badge tone="primary" size="sm">
                        {effectiveTotalOrigMinor > 0
                          ? formatMinorMoney(effectiveTotalOrigMinor, originalCurrency)
                          : "Selected"}
                      </Badge>
                    )}
                  </button>
                );
              })}
            </div>
          ) : (
            <div className="flex flex-col gap-3">
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  type="button"
                  size="xs"
                  variant="outline"
                  onClick={handleSplitPayersEqually}
                  disabled={effectiveTotalOrigMinor <= 0}
                >
                  Split evenly
                </Button>
                <Button
                  type="button"
                  size="xs"
                  variant="ghost"
                  onClick={() => setPayerAmountsOrigMinor({})}
                >
                  Clear amounts
                </Button>
              </div>

              <div className="flex flex-col gap-2">
                {visibleMembers.map((m) => {
                  const valMinor = payerAmountsOrigMinor[m.id] ?? 0;
                  return (
                    <div
                      key={m.id}
                      className="flex items-center justify-between gap-2 rounded-xl border border-border bg-card px-3 py-2"
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <Avatar name={m.name} size="xs" />
                        <span className="truncate text-[13px] font-medium">
                          {m.isSelf ? `${m.name} (You)` : m.name}
                        </span>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <span className="text-[12px] text-muted-foreground">
                          {origCurrencyCfg.symbol}
                        </span>
                        <input
                          type="number"
                          min="0"
                          step={stepMajor}
                          inputMode="decimal"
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
                          className="h-8 w-24 rounded-lg border border-[var(--border-field)] bg-[var(--surface-field)] px-2 text-right text-[13px] font-semibold tabular-nums outline-none focus:border-primary"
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
                            className="rounded-lg bg-secondary px-2 py-1 text-[10.5px] font-semibold text-primary hover:bg-primary hover:text-primary-foreground cursor-pointer"
                          >
                            +Rest
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>

              <div className="flex items-center justify-between rounded-xl border border-border bg-muted/35 px-3 py-2 text-[12px] tabular-nums">
                <span>
                  Contributed:{" "}
                  <strong className="text-foreground">
                    {formatMinorMoney(splitCalc.payersOriginalSum, originalCurrency)}
                  </strong>{" "}
                  of {formatMinorMoney(effectiveTotalOrigMinor, originalCurrency)}
                </span>
                <span
                  className={cn(
                    "font-semibold",
                    splitCalc.payersRemainingOriginalMinor === 0
                      ? "text-[#16794F]"
                      : "text-[#C0362C]"
                  )}
                >
                  {splitCalc.payersRemainingOriginalMinor === 0
                    ? "Exact match"
                    : splitCalc.payersRemainingOriginalMinor > 0
                      ? `${formatMinorMoney(splitCalc.payersRemainingOriginalMinor, originalCurrency)} short`
                      : `${formatMinorMoney(-splitCalc.payersRemainingOriginalMinor, originalCurrency)} over`}
                </span>
              </div>
            </div>
          )}

          <div className="flex justify-end pt-1">
            <Button
              type="button"
              variant="primary"
              onClick={() => setPayerPickerOpen(false)}
            >
              Done
            </Button>
          </div>
        </div>
      </ResponsiveSubModal>

      {/* DEDICATED SPLIT OPTIONS SUB-MODAL / BOTTOM SHEET */}
      <ResponsiveSubModal
        open={splitPickerOpen}
        onOpenChange={setSplitPickerOpen}
        title="Choose split options"
        description={methodMeta.shortDesc}
        size="lg"
      >
        <div className="flex flex-col gap-4">
          {/* 8 Split Methods Grid */}
          <div className="grid grid-cols-4 gap-1.5 sm:grid-cols-8">
            {SPLIT_METHOD_META.map((tab) => {
              const active = splitMethod === tab.value;
              return (
                <button
                  key={tab.value}
                  type="button"
                  onClick={() => handleMethodChange(tab.value)}
                  className={cn(
                    "flex flex-col items-center justify-center gap-1 rounded-xl border px-1.5 py-2 text-[11px] font-semibold transition-[border-color,background-color,color,box-shadow,transform] duration-200 active:scale-[0.97] cursor-pointer",
                    active
                      ? "border-primary bg-primary text-primary-foreground shadow-xs"
                      : "border-border bg-card text-muted-foreground hover:border-primary/40 hover:text-foreground"
                  )}
                >
                  {tab.icon}
                  <span className="truncate max-w-full">{tab.label}</span>
                </button>
              );
            })}
          </div>

          {pendingMethodSwitch && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-500/35 bg-amber-50/85 px-3 py-2 text-[11.5px] text-amber-950">
              <span>
                Switching split mode keeps selected members, but replaces your custom{" "}
                <strong>{splitMethod}</strong> allocations.
              </span>
              <div className="flex items-center gap-1.5">
                <Button
                  type="button"
                  size="xs"
                  variant="ghost"
                  onClick={() => setPendingMethodSwitch(null)}
                >
                  Keep current
                </Button>
                <Button
                  type="button"
                  size="xs"
                  variant="primary"
                  onClick={() => applySplitMethod(pendingMethodSwitch)}
                >
                  Switch anyway
                </Button>
              </div>
            </div>
          )}

          {splitMethod !== "personal" && splitMethod !== "itemized" && (
            <div className="flex flex-wrap items-center justify-between gap-2 text-[11.5px]">
              <div className="flex flex-wrap items-center gap-1.5">
                <Button
                  type="button"
                  size="xs"
                  variant="outline"
                  onClick={() =>
                    setSelectedIds(
                      visibleMembers.filter((m) => m.status !== "left").map((m) => m.id)
                    )
                  }
                >
                  Select all
                </Button>
                <Button
                  type="button"
                  size="xs"
                  variant="outline"
                  onClick={() => setSelectedIds([])}
                >
                  Deselect all
                </Button>
                <Button
                  type="button"
                  size="xs"
                  variant="ghost"
                  onClick={handleResetSplit}
                >
                  Reset split
                </Button>
                {splitMethod === "percent" && (
                  <Button
                    type="button"
                    size="xs"
                    variant="secondary"
                    onClick={handleResetEqualPercent}
                  >
                    Equal %
                  </Button>
                )}
              </div>

              {(splitMethod === "equal" ||
                splitMethod === "percent" ||
                splitMethod === "shares") && (
                <button
                  type="button"
                  onClick={() => setShowPresetForm((v) => !v)}
                  className="inline-flex items-center gap-1 font-medium text-primary hover:underline cursor-pointer"
                >
                  <Bookmark size={11} /> Save as preset
                </button>
              )}
            </div>
          )}

          <div className="trekko-collapse" data-open={showPresetForm} inert={!showPresetForm || undefined}>
            <div>
            <div className="flex items-center gap-2 rounded-xl border border-border bg-secondary/30 p-2.5">
              <input
                type="text"
                placeholder="Preset name (e.g. Couples 2:1)"
                value={presetNameInput}
                onChange={(e) => setPresetNameInput(e.target.value)}
                className="h-8 flex-1 rounded-lg border border-[var(--border-field)] bg-[var(--surface-field)] px-2.5 text-[12px] outline-none focus:border-primary"
              />
              <Button
                type="button"
                size="xs"
                variant="primary"
                disabled={!presetNameInput.trim()}
                onClick={() => {
                  onSavePreset({
                    id: `preset-${Date.now()}`,
                    name: presetNameInput.trim(),
                    splitMethod,
                    participantIds: selectedIds,
                    percentByMember:
                      splitMethod === "percent" ? percentByMember : undefined,
                    sharesByMember:
                      splitMethod === "shares" ? sharesByMember : undefined,
                  });
                  setPresetNameInput("");
                  setShowPresetForm(false);
                }}
              >
                Save preset
              </Button>
            </div>
            </div>
          </div>

          {splitMethod === "personal" ? (
            <div className="flex flex-col gap-3 rounded-xl border border-border bg-muted/25 p-3.5">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <div className="text-[13px] font-semibold text-foreground">
                    Personal expense (zero group debt)
                  </div>
                  <div className="text-[11.5px] text-muted-foreground">
                    Recorded solely against your personal spending.
                  </div>
                </div>
                <Badge tone="neutral" size="sm">
                  {formatMinorMoney(splitCalc.totalOriginalMinor, originalCurrency)}
                </Badge>
              </div>
              <Switch
                checked={isPrivate}
                onCheckedChange={setIsPrivate}
                label="Keep completely private (hidden from group members, exports, and API responses)"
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
            <div className="flex flex-col gap-2">
              {splitMethod === "reimbursement" && (
                <div className="flex flex-col gap-2 rounded-xl border border-primary/20 bg-secondary/20 p-3 text-[11.5px]">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-medium text-primary">
                      Payers paid on behalf of beneficiaries — payers&apos; share is{" "}
                      {formatMinorMoney(0, originalCurrency)}.
                    </span>
                    <Checkbox
                      checked={reimbCustomMode}
                      onCheckedChange={setReimbCustomMode}
                      label="Exact amount per beneficiary"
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

              {splitMethod === "adjustment" && (
                <div className="flex flex-col gap-1 rounded-xl border border-border bg-muted/30 px-3 py-2 text-[11.5px] text-muted-foreground">
                  <span>
                    Adjustments are deducted from the bill first; the remaining common pool is split equally. Final member shares must stay non-negative.
                  </span>
                  <div className="flex flex-wrap gap-x-3 gap-y-1 font-medium text-foreground tabular-nums">
                    <span>
                      Common pool:{" "}
                      {formatMinorMoney(adjustmentCommonPoolOrig, originalCurrency)}
                    </span>
                    <span>
                      Base equal share:{" "}
                      {formatMinorMoney(adjustmentBaseEqualOrig, originalCurrency)}/person
                    </span>
                    <span>
                      Net adjustments:{" "}
                      {formatMinorMoney(adjustmentSumOrig, originalCurrency, { signed: true })}
                    </span>
                  </div>
                </div>
              )}

              {visibleMembers.map((m) => {
                const checked = selectedIds.includes(m.id);
                const computedOrig = splitCalc.allocatedOriginalByMember[m.id] ?? 0;

                return (
                  <div
                    key={m.id}
                    className={cn(
                      "flex flex-wrap items-center justify-between gap-2.5 rounded-xl border px-3 py-2 transition-colors",
                      checked
                        ? "border-border bg-card"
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
                        <div className="truncate text-[13px] font-medium text-foreground">
                          {m.isSelf ? `${m.name} (You)` : m.name}
                        </div>
                      </div>
                    </div>

                    {checked && (
                      <div className="flex items-center gap-2">
                        {splitMethod === "percent" && (
                          <div className="flex items-center gap-1">
                            <input
                              type="number"
                              min="0"
                              max="100"
                              step="0.5"
                              inputMode="decimal"
                              value={percentByMember[m.id] ?? 0}
                              onChange={(e) =>
                                setPercentByMember((prev) => ({
                                  ...prev,
                                  [m.id]: Math.max(0, Number(e.target.value) || 0),
                                }))
                              }
                              className="h-7 w-16 rounded-lg border border-[var(--border-field)] bg-[var(--surface-field)] px-2 text-right font-semibold tabular-nums outline-none focus:border-primary"
                            />
                            <span className="text-[12px] text-muted-foreground">%</span>
                            {Math.abs(remainingPctValue) > 0.001 && (
                              <button
                                type="button"
                                onClick={() =>
                                  setPercentByMember((prev) => ({
                                    ...prev,
                                    [m.id]: Math.max(
                                      0,
                                      Number(((prev[m.id] ?? 0) + remainingPctValue).toFixed(2))
                                    ),
                                  }))
                                }
                                className="rounded bg-secondary px-1.5 py-0.5 text-[10px] font-semibold text-primary hover:bg-primary hover:text-primary-foreground cursor-pointer"
                              >
                                +Rest
                              </button>
                            )}
                          </div>
                        )}

                        {(splitMethod === "exact" ||
                          (splitMethod === "reimbursement" && reimbCustomMode)) && (
                          <div className="flex items-center gap-1">
                            <span className="text-[12px] text-muted-foreground">
                              {origCurrencyCfg.symbol}
                            </span>
                            <input
                              type="number"
                              min="0"
                              step={stepMajor}
                              inputMode="decimal"
                              value={
                                exactOrigByMember[m.id] !== undefined &&
                                exactOrigByMember[m.id] > 0
                                  ? fromMinorUnits(exactOrigByMember[m.id], originalCurrency)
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
                              className="h-7 w-22 rounded-lg border border-[var(--border-field)] bg-[var(--surface-field)] px-2 text-right font-semibold tabular-nums outline-none focus:border-primary"
                            />
                            {splitCalc.remainingOriginalMinor !== 0 && (
                              <button
                                type="button"
                                onClick={() =>
                                  setExactOrigByMember((prev) => ({
                                    ...prev,
                                    [m.id]: Math.max(
                                      0,
                                      (prev[m.id] ?? 0) + splitCalc.remainingOriginalMinor
                                    ),
                                  }))
                                }
                                className="rounded bg-secondary px-1.5 py-0.5 text-[10px] font-semibold text-primary hover:bg-primary hover:text-primary-foreground cursor-pointer"
                              >
                                +Rest
                              </button>
                            )}
                          </div>
                        )}

                        {splitMethod === "shares" && (
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              aria-label={`Decrease shares for ${m.name}`}
                              onClick={() =>
                                setSharesByMember((prev) => ({
                                  ...prev,
                                  [m.id]: Math.max(0, (prev[m.id] ?? 0) - 0.5),
                                }))
                              }
                              className="grid size-7 place-items-center rounded-lg border border-border bg-background hover:bg-muted cursor-pointer"
                            >
                              <Minus size={12} />
                            </button>
                            <input
                              type="number"
                              min="0"
                              step="0.5"
                              inputMode="decimal"
                              value={sharesByMember[m.id] ?? 0}
                              onChange={(e) =>
                                setSharesByMember((prev) => ({
                                  ...prev,
                                  [m.id]: Math.max(0, Number(e.target.value) || 0),
                                }))
                              }
                              className="h-7 w-14 rounded-lg border border-[var(--border-field)] bg-[var(--surface-field)] px-1.5 text-center font-semibold tabular-nums outline-none focus:border-primary"
                            />
                            <button
                              type="button"
                              aria-label={`Increase shares for ${m.name}`}
                              onClick={() =>
                                setSharesByMember((prev) => ({
                                  ...prev,
                                  [m.id]: (prev[m.id] ?? 0) + 0.5,
                                }))
                              }
                              className="grid size-7 place-items-center rounded-lg border border-border bg-background hover:bg-muted cursor-pointer"
                            >
                              <PlusCircle size={12} />
                            </button>
                          </div>
                        )}

                        {splitMethod === "adjustment" && (
                          <div className="flex items-center gap-1">
                            <span className="text-[11px] text-muted-foreground">
                              +/− {origCurrencyCfg.symbol}
                            </span>
                            <input
                              type="number"
                              step={stepMajor}
                              inputMode="decimal"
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
                              className="h-7 w-20 rounded-lg border border-[var(--border-field)] bg-[var(--surface-field)] px-2 text-right font-semibold tabular-nums outline-none focus:border-primary"
                            />
                          </div>
                        )}

                        <div className="min-w-[78px] text-right tabular-nums">
                          <div className="text-[13px] font-semibold text-foreground">
                            {formatMinorMoney(computedOrig, originalCurrency)}
                          </div>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          {/* Split Sub-Modal Sticky Footer */}
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3 text-[12px] tabular-nums">
            <div>
              {splitCalc.valid ? (
                <Badge tone="success" size="sm" icon={<CheckCircle2 size={11} />}>
                  {`Allocated ${formatMinorMoney(allocatedOriginalTotal, originalCurrency)} / ${formatMinorMoney(splitCalc.totalOriginalMinor, originalCurrency)}`}
                </Badge>
              ) : (
                <span className="font-medium text-destructive">{splitCalc.error}</span>
              )}
            </div>
            <Button
              type="button"
              variant="primary"
              onClick={() => setSplitPickerOpen(false)}
            >
              Apply split
            </Button>
          </div>
        </div>
      </ResponsiveSubModal>
    </form>
  );
}
