import type {
  CurrencyCode,
  ExpenseCategoryMeta,
  ExpenseParticipantShare,
  ExpensePayer,
  ItemizedBillSpec,
  ReimbursementStatus,
  SettlementRecord,
  SplitMethod,
  SplitType,
  Traveler,
  Trip,
  TripExpense,
} from "../types/trip";

// Legacy pending entries were already recorded payments. They now affect the
// ledger immediately, while rejected/cancelled/reversed entries remain excluded.
export function isRecordedPayment(settlement: SettlementRecord): boolean {
  return settlement.status === "confirmed" || settlement.status === "pending_confirmation";
}

export function normalizeRecordedPayments(trip: Trip): Trip {
  return {
    ...trip,
    settlements: trip.settlements?.map((entry) => entry.status === "pending_confirmation"
      ? { ...entry, status: "confirmed" as const }
      : entry),
    notifications: trip.notifications?.filter((notification) => notification.kind !== "settlement_confirmation_needed"),
    activityLogs: trip.activityLogs?.map((entry) => entry.action === "settlement_recorded"
      ? { ...entry, summary: entry.summary.replace(/ \(pending confirmation\)$/i, "").replace("logged pending repayment to", "paid") }
      : entry),
  };
}

export interface CurrencyEngineMeta {
  code: CurrencyCode;
  symbol: string;
  locale: string;
  minorDigits: number;
  /** Approximate 1 unit = X INR baseline used only as default rate suggestion */
  inrPerUnit: number;
}

export const CURRENCY_ENGINE_META: Record<CurrencyCode, CurrencyEngineMeta> = {
  INR: { code: "INR", symbol: "₹", locale: "en-IN", minorDigits: 2, inrPerUnit: 1 },
  USD: { code: "USD", symbol: "$", locale: "en-US", minorDigits: 2, inrPerUnit: 84.5 },
  EUR: { code: "EUR", symbol: "€", locale: "en-IE", minorDigits: 2, inrPerUnit: 91.2 },
  GBP: { code: "GBP", symbol: "£", locale: "en-GB", minorDigits: 2, inrPerUnit: 107.0 },
  JPY: { code: "JPY", symbol: "¥", locale: "ja-JP", minorDigits: 0, inrPerUnit: 0.56 },
  AED: { code: "AED", symbol: "AED", locale: "en-AE", minorDigits: 2, inrPerUnit: 23.0 },
  THB: { code: "THB", symbol: "฿", locale: "th-TH", minorDigits: 2, inrPerUnit: 2.45 },
  SGD: { code: "SGD", symbol: "S$", locale: "en-SG", minorDigits: 2, inrPerUnit: 63.0 },
  CHF: { code: "CHF", symbol: "CHF", locale: "de-CH", minorDigits: 2, inrPerUnit: 96.0 },
};

export const ENGINE_LEGACY_CATEGORY_MAP: Record<string, string> = {
  stay: "accommodation",
  transport: "taxi",
  gear: "shopping",
};

export function normalizeCategoryId(categoryId: string): string {
  return ENGINE_LEGACY_CATEGORY_MAP[categoryId] ?? categoryId;
}

export function getCurrencyMeta(code?: CurrencyCode): CurrencyEngineMeta {
  if (code && CURRENCY_ENGINE_META[code]) {
    return CURRENCY_ENGINE_META[code];
  }
  return CURRENCY_ENGINE_META.INR;
}

export function minorFactor(code?: CurrencyCode): number {
  return 10 ** getCurrencyMeta(code).minorDigits;
}

export function toMinorUnits(amountMajor: number, code?: CurrencyCode): number {
  if (!Number.isFinite(amountMajor)) return 0;
  return Math.round(amountMajor * minorFactor(code));
}

export function fromMinorUnits(amountMinor: number, code?: CurrencyCode): number {
  if (!Number.isFinite(amountMinor)) return 0;
  return amountMinor / minorFactor(code);
}

export function getDefaultExchangeRate(
  fromCurrency: CurrencyCode,
  toCurrency: CurrencyCode
): number {
  if (fromCurrency === toCurrency) return 1;
  const fromInr = getCurrencyMeta(fromCurrency).inrPerUnit;
  const toInr = getCurrencyMeta(toCurrency).inrPerUnit;
  if (toInr <= 0) return 1;
  return Number((fromInr / toInr).toFixed(6));
}

/**
 * Converts integer minor units from one currency to target currency using an
 * explicit exchange rate (1 major unit of `from` = `exchangeRate` major units of `to`).
 */
export function convertMinorUnits(
  amountMinor: number,
  fromCurrency: CurrencyCode,
  toCurrency: CurrencyCode,
  exchangeRate: number
): number {
  if (fromCurrency === toCurrency || exchangeRate === 1) {
    return Math.round(amountMinor);
  }
  const fromFactor = minorFactor(fromCurrency);
  const toFactor = minorFactor(toCurrency);
  return Math.round((amountMinor / fromFactor) * exchangeRate * toFactor);
}

export function formatMinorMoney(
  amountMinor: number,
  code: CurrencyCode = "INR",
  options?: { signed?: boolean; compactDecimals?: boolean }
): string {
  const cfg = getCurrencyMeta(code);
  const absMajor = Math.abs(amountMinor) / minorFactor(code);
  const hasFraction = cfg.minorDigits > 0 && Math.abs(amountMinor) % minorFactor(code) !== 0;
  const maxFrac = options?.compactDecimals === false ? cfg.minorDigits : hasFraction ? cfg.minorDigits : 0;
  const formatted = new Intl.NumberFormat(cfg.locale, {
    style: "currency",
    currency: cfg.code,
    minimumFractionDigits: hasFraction ? cfg.minorDigits : 0,
    maximumFractionDigits: maxFrac,
  }).format(absMajor);

  if (options?.signed) {
    if (amountMinor > 0) return `+${formatted}`;
    if (amountMinor < 0) return `−${formatted}`;
  } else if (amountMinor < 0) {
    return `−${formatted}`;
  }
  return formatted;
}

export interface ProportionalTarget {
  id: string;
  weight: number;
}

/**
 * Deterministic largest-remainder integer allocator using BigInt arithmetic so
 * split shares, itemized taxes, and weights NEVER gain or lose 1 minor unit.
 */
export function allocateProportionalMinor(
  totalMinor: number,
  targets: ProportionalTarget[]
): Record<string, number> {
  const result: Record<string, number> = {};
  if (targets.length === 0) return result;
  for (const t of targets) result[t.id] = 0;

  const positive = targets.filter((t) => t.weight > 0);
  if (positive.length === 0 || totalMinor === 0) return result;

  // Scale decimal weights cleanly to integer weights without FP loss
  const scaledWeights = positive.map((t) => ({
    id: t.id,
    w: BigInt(Math.max(0, Math.round(t.weight * 10000))),
  }));
  const sumW = scaledWeights.reduce((acc, item) => acc + item.w, 0n);
  if (sumW <= 0n) return result;

  const sign = totalMinor < 0 ? -1 : 1;
  const absTotal = BigInt(Math.abs(Math.round(totalMinor)));

  let distributed = 0n;
  const remainders: { id: string; rem: bigint; index: number }[] = [];

  scaledWeights.forEach((item, index) => {
    const num = absTotal * item.w;
    const base = num / sumW;
    const rem = num % sumW;
    result[item.id] = sign * Number(base);
    distributed += base;
    remainders.push({ id: item.id, rem, index });
  });

  const leftover = Number(absTotal - distributed);
  remainders.sort((a, b) => {
    if (b.rem !== a.rem) return b.rem > a.rem ? 1 : -1;
    if (a.index !== b.index) return a.index - b.index;
    return a.id.localeCompare(b.id);
  });

  for (let i = 0; i < leftover && i < remainders.length; i += 1) {
    result[remainders[i].id] += sign;
  }

  return result;
}

/**
 * Splits a signed integer pool evenly across target IDs so sum(result) === totalMinor.
 * Handles negative pools deterministically (used by Adjustment splits before adding positive offsets).
 */
export function allocateSignedEqualMinor(
  totalMinor: number,
  memberIds: string[]
): Record<string, number> {
  const out: Record<string, number> = {};
  if (memberIds.length === 0) return out;
  const n = memberIds.length;
  const base = Math.floor(totalMinor / n);
  let rem = totalMinor - base * n;
  const ordered = [...memberIds];
  for (const id of ordered) {
    const bump = rem > 0 ? 1 : 0;
    if (rem > 0) rem -= 1;
    out[id] = base + bump;
  }
  return out;
}

export interface ItemizedCalculationResult {
  valid: boolean;
  error?: string;
  itemsSubtotalMinor: number;
  taxMinor: number;
  tipMinor: number;
  serviceMinor: number;
  deliveryMinor: number;
  billDiscountMinor: number;
  grandTotalMinor: number;
  participantSubtotalsMinor: Record<string, number>;
  participantExtrasMinor: Record<string, number>;
  participantTotalsMinor: Record<string, number>;
  participantIds: string[];
}

export function calculateItemizedBill(
  spec: ItemizedBillSpec,
  allMemberIds: string[]
): ItemizedCalculationResult {
  const memberSet = new Set<string>();
  const participantSubtotalsMinor: Record<string, number> = {};
  for (const id of allMemberIds) participantSubtotalsMinor[id] = 0;

  if (!spec.items || spec.items.length === 0) {
    return {
      valid: false,
      error: "Add at least one bill item.",
      itemsSubtotalMinor: 0,
      taxMinor: spec.taxMinor ?? 0,
      tipMinor: spec.tipMinor ?? 0,
      serviceMinor: spec.serviceMinor ?? 0,
      deliveryMinor: spec.deliveryMinor ?? 0,
      billDiscountMinor: spec.billDiscountMinor ?? 0,
      grandTotalMinor: 0,
      participantSubtotalsMinor,
      participantExtrasMinor: {},
      participantTotalsMinor: {},
      participantIds: [],
    };
  }

  let itemsSubtotalMinor = 0;

  for (const item of spec.items) {
    const qty = Math.max(0, Number(item.quantity) || 0);
    const unit = Math.max(0, Math.round(item.unitPriceMinor || 0));
    const disc = Math.max(0, Math.round(item.discountMinor || 0));
    const gross = Math.round(qty * unit);
    const net = gross - disc;
    if (net < 0) {
      return {
        valid: false,
        error: `Discount exceeds line total for “${item.name || "item"}”.`,
        itemsSubtotalMinor: 0,
        taxMinor: spec.taxMinor ?? 0,
        tipMinor: spec.tipMinor ?? 0,
        serviceMinor: spec.serviceMinor ?? 0,
        deliveryMinor: spec.deliveryMinor ?? 0,
        billDiscountMinor: spec.billDiscountMinor ?? 0,
        grandTotalMinor: 0,
        participantSubtotalsMinor,
        participantExtrasMinor: {},
        participantTotalsMinor: {},
        participantIds: [],
      };
    }

    const assigned = item.assignedToIds.filter(Boolean);
    if (net > 0 && assigned.length === 0) {
      return {
        valid: false,
        error: `Assign “${item.name || "an item"}” to at least one participant.`,
        itemsSubtotalMinor: 0,
        taxMinor: spec.taxMinor ?? 0,
        tipMinor: spec.tipMinor ?? 0,
        serviceMinor: spec.serviceMinor ?? 0,
        deliveryMinor: spec.deliveryMinor ?? 0,
        billDiscountMinor: spec.billDiscountMinor ?? 0,
        grandTotalMinor: 0,
        participantSubtotalsMinor,
        participantExtrasMinor: {},
        participantTotalsMinor: {},
        participantIds: [],
      };
    }

    itemsSubtotalMinor += net;
    for (const id of assigned) memberSet.add(id);

    if (net > 0 && assigned.length > 0) {
      const weights = assigned.map((id) => ({
        id,
        weight: Math.max(0, item.weightByMemberId?.[id] ?? 1),
      }));
      const sumW = weights.reduce((acc, w) => acc + w.weight, 0);
      if (sumW <= 0) {
        return {
          valid: false,
          error: `Check weights on “${item.name || "item"}”.`,
          itemsSubtotalMinor: 0,
          taxMinor: spec.taxMinor ?? 0,
          tipMinor: spec.tipMinor ?? 0,
          serviceMinor: spec.serviceMinor ?? 0,
          deliveryMinor: spec.deliveryMinor ?? 0,
          billDiscountMinor: spec.billDiscountMinor ?? 0,
          grandTotalMinor: 0,
          participantSubtotalsMinor,
          participantExtrasMinor: {},
          participantTotalsMinor: {},
          participantIds: [],
        };
      }
      const alloc = allocateProportionalMinor(net, weights);
      for (const id of assigned) {
        participantSubtotalsMinor[id] = (participantSubtotalsMinor[id] ?? 0) + (alloc[id] ?? 0);
      }
    }
  }

  const taxMinor = Math.max(0, Math.round(spec.taxMinor || 0));
  const tipMinor = Math.max(0, Math.round(spec.tipMinor || 0));
  const serviceMinor = Math.max(0, Math.round(spec.serviceMinor || 0));
  const deliveryMinor = Math.max(0, Math.round(spec.deliveryMinor || 0));
  const billDiscountMinor = Math.max(0, Math.round(spec.billDiscountMinor || 0));
  const netExtrasMinor = taxMinor + tipMinor + serviceMinor + deliveryMinor - billDiscountMinor;
  const grandTotalMinor = itemsSubtotalMinor + netExtrasMinor;

  if (grandTotalMinor <= 0) {
    return {
      valid: false,
      error: "Itemized bill grand total must be greater than 0.",
      itemsSubtotalMinor,
      taxMinor,
      tipMinor,
      serviceMinor,
      deliveryMinor,
      billDiscountMinor,
      grandTotalMinor,
      participantSubtotalsMinor,
      participantExtrasMinor: {},
      participantTotalsMinor: {},
      participantIds: Array.from(memberSet),
    };
  }

  const participantIds = allMemberIds.filter((id) => memberSet.has(id));
  for (const id of memberSet) {
    if (!participantIds.includes(id)) participantIds.push(id);
  }

  let participantExtrasMinor: Record<string, number> = {};
  for (const id of participantIds) participantExtrasMinor[id] = 0;

  if (spec.extraDistribution === "manual") {
    let manualSum = 0;
    for (const id of participantIds) {
      const val = Math.round(spec.manualExtraMinor?.[id] ?? 0);
      participantExtrasMinor[id] = val;
      manualSum += val;
    }
    if (manualSum !== netExtrasMinor) {
      return {
        valid: false,
        error: "Manual tax/tip/discount adjustments must equal net extras.",
        itemsSubtotalMinor,
        taxMinor,
        tipMinor,
        serviceMinor,
        deliveryMinor,
        billDiscountMinor,
        grandTotalMinor,
        participantSubtotalsMinor,
        participantExtrasMinor,
        participantTotalsMinor: {},
        participantIds,
      };
    }
  } else if (spec.extraDistribution === "equal") {
    participantExtrasMinor = allocateProportionalMinor(
      netExtrasMinor,
      participantIds.map((id) => ({ id, weight: 1 }))
    );
  } else {
    // Proportional to each person's itemized subtotal
    const totalSub = participantIds.reduce(
      (acc, id) => acc + Math.max(0, participantSubtotalsMinor[id] ?? 0),
      0
    );
    participantExtrasMinor = allocateProportionalMinor(
      netExtrasMinor,
      participantIds.map((id) => ({
        id,
        weight: totalSub > 0 ? Math.max(0, participantSubtotalsMinor[id] ?? 0) : 1,
      }))
    );
  }

  const participantTotalsMinor: Record<string, number> = {};
  for (const id of participantIds) {
    const finalVal = (participantSubtotalsMinor[id] ?? 0) + (participantExtrasMinor[id] ?? 0);
    if (finalVal < 0) {
      return {
        valid: false,
        error: "Discounts cannot make any participant share negative.",
        itemsSubtotalMinor,
        taxMinor,
        tipMinor,
        serviceMinor,
        deliveryMinor,
        billDiscountMinor,
        grandTotalMinor,
        participantSubtotalsMinor,
        participantExtrasMinor,
        participantTotalsMinor: {},
        participantIds,
      };
    }
    participantTotalsMinor[id] = finalVal;
  }

  return {
    valid: true,
    itemsSubtotalMinor,
    taxMinor,
    tipMinor,
    serviceMinor,
    deliveryMinor,
    billDiscountMinor,
    grandTotalMinor,
    participantSubtotalsMinor,
    participantExtrasMinor,
    participantTotalsMinor,
    participantIds,
  };
}

export interface SplitComputationInput {
  totalOriginalMinor: number;
  originalCurrency: CurrencyCode;
  baseCurrency: CurrencyCode;
  exchangeRate: number;
  splitMethod: SplitMethod;
  payers: { memberId: string; paidOriginalMinor: number }[];
  participantIds: string[];
  /** For percent: value in percent 0..100 (converted to bps * 100) */
  percentByMember?: Record<string, number>;
  /** For exact: original currency minor units */
  exactOriginalByMember?: Record<string, number>;
  /** For shares: weight >= 0 */
  sharesByMember?: Record<string, number>;
  /** For adjustment: signed +/- original currency minor units */
  adjustmentOriginalByMember?: Record<string, number>;
  /** For reimbursement: explicit original minor if not divided equally among beneficiaries */
  reimbursementExactOriginalByMember?: Record<string, number>;
  /** For itemized: full itemized bill spec */
  itemizedBill?: ItemizedBillSpec;
  /** Owner ID for personal expenses */
  personalOwnerId?: string;
}

export interface SplitComputationResult {
  valid: boolean;
  error?: string;
  totalOriginalMinor: number;
  totalBaseMinor: number;
  payersOriginalSum: number;
  payersRemainingOriginalMinor: number;
  payers: ExpensePayer[];
  shares: ExpenseParticipantShare[];
  allocatedOriginalByMember: Record<string, number>;
  allocatedBaseByMember: Record<string, number>;
  remainingOriginalMinor: number;
  remainingPercentBps?: number;
  splitWithIds: string[];
}

export function calculateSplitAllocations(
  input: SplitComputationInput
): SplitComputationResult {
  let effectiveTotalOriginalMinor = Math.round(input.totalOriginalMinor || 0);
  const allMemberIds = Array.from(
    new Set([
      ...input.payers.map((p) => p.memberId),
      ...input.participantIds,
      ...(input.personalOwnerId ? [input.personalOwnerId] : []),
    ])
  );

  // Itemized derives effective total from items + tax + tip + extras - discounts if provided
  let itemizedCalc: ItemizedCalculationResult | null = null;
  if (input.splitMethod === "itemized") {
    if (!input.itemizedBill) {
      return {
        valid: false,
        error: "Add at least one itemized line item.",
        totalOriginalMinor: 0,
        totalBaseMinor: 0,
        payersOriginalSum: 0,
        payersRemainingOriginalMinor: 0,
        payers: [],
        shares: [],
        allocatedOriginalByMember: {},
        allocatedBaseByMember: {},
        remainingOriginalMinor: 0,
        splitWithIds: [],
      };
    }
    itemizedCalc = calculateItemizedBill(input.itemizedBill, allMemberIds);
    if (itemizedCalc.grandTotalMinor > 0) {
      effectiveTotalOriginalMinor = itemizedCalc.grandTotalMinor;
    }
  }

  const totalBaseMinor = convertMinorUnits(
    effectiveTotalOriginalMinor,
    input.originalCurrency,
    input.baseCurrency,
    input.exchangeRate
  );

  // Validate payers sum strictly equals total expense amount (deduplicating repeated member entries)
  const payerMap = new Map<string, number>();
  for (const p of input.payers) {
    const amt = Math.max(0, Math.round(p.paidOriginalMinor || 0));
    if (amt > 0) {
      payerMap.set(p.memberId, (payerMap.get(p.memberId) ?? 0) + amt);
    }
  }
  const cleanPayersOrig = Array.from(payerMap.entries()).map(([memberId, paidOriginalMinor]) => ({
    memberId,
    paidOriginalMinor,
  }));

  const payersOriginalSum = cleanPayersOrig.reduce(
    (acc, p) => acc + p.paidOriginalMinor,
    0
  );
  const payersRemainingOriginalMinor = effectiveTotalOriginalMinor - payersOriginalSum;

  const payersBaseMap =
    payersOriginalSum > 0 && totalBaseMinor > 0
      ? allocateProportionalMinor(
          totalBaseMinor,
          cleanPayersOrig.map((p) => ({ id: p.memberId, weight: p.paidOriginalMinor }))
        )
      : {};
  const payers: ExpensePayer[] = cleanPayersOrig.map((p) => ({
    memberId: p.memberId,
    paidMinor: payersBaseMap[p.memberId] ?? 0,
    paidOriginalMinor: p.paidOriginalMinor,
  }));

  const makeFailure = (
    error: string,
    extra?: {
      allocatedOriginalByMember?: Record<string, number>;
      remainingOriginalMinor?: number;
      remainingPercentBps?: number;
      splitWithIds?: string[];
    }
  ): SplitComputationResult => {
    const origMap = extra?.allocatedOriginalByMember ?? {};
    const baseMap: Record<string, number> = {};
    for (const [k, v] of Object.entries(origMap)) {
      baseMap[k] = convertMinorUnits(
        v,
        input.originalCurrency,
        input.baseCurrency,
        input.exchangeRate
      );
    }
    return {
      valid: false,
      error,
      totalOriginalMinor: effectiveTotalOriginalMinor,
      totalBaseMinor,
      payersOriginalSum,
      payersRemainingOriginalMinor,
      payers,
      shares: [],
      allocatedOriginalByMember: origMap,
      allocatedBaseByMember: baseMap,
      remainingOriginalMinor:
        extra?.remainingOriginalMinor ??
        effectiveTotalOriginalMinor -
          Object.values(origMap).reduce((a, b) => a + b, 0),
      remainingPercentBps: extra?.remainingPercentBps,
      splitWithIds: extra?.splitWithIds ?? input.participantIds,
    };
  };

  if (effectiveTotalOriginalMinor <= 0 || totalBaseMinor <= 0) {
    return makeFailure(
      itemizedCalc && !itemizedCalc.valid && itemizedCalc.error
        ? itemizedCalc.error
        : "Enter an expense amount greater than 0."
    );
  }

  let allocatedOrig: Record<string, number> = {};
  let splitWithIds = [...input.participantIds];
  let remainingPercentBps: number | undefined;
  const percentBpsByMember: Record<string, number> = {};
  const weightSharesMilli: Record<string, number> = {};
  const adjMap: Record<string, number> = {};

  switch (input.splitMethod) {
    case "personal": {
      const ownerId =
        input.personalOwnerId || cleanPayersOrig[0]?.memberId || allMemberIds[0];
      if (!ownerId) return makeFailure("No active member for personal expense.");
      splitWithIds = [ownerId];
      allocatedOrig = { [ownerId]: effectiveTotalOriginalMinor };
      break;
    }

    case "equal": {
      if (splitWithIds.length === 0) {
        return makeFailure("Select at least one participant.");
      }
      allocatedOrig = allocateProportionalMinor(
        effectiveTotalOriginalMinor,
        splitWithIds.map((id) => ({ id, weight: 1 }))
      );
      break;
    }

    case "percent": {
      if (splitWithIds.length === 0) {
        return makeFailure("Select at least one participant.");
      }
      let sumBps = 0;
      for (const id of splitWithIds) {
        const rawPct = input.percentByMember?.[id] ?? 0;
        const bps = Math.round(rawPct * 100);
        if (bps < 0) {
          return makeFailure("Percentages cannot be negative.");
        }
        percentBpsByMember[id] = bps;
        sumBps += bps;
      }
      remainingPercentBps = 10000 - sumBps;
      allocatedOrig = allocateProportionalMinor(
        Math.round((effectiveTotalOriginalMinor * Math.min(10000, sumBps)) / 10000),
        splitWithIds.map((id) => ({ id, weight: percentBpsByMember[id] ?? 0 }))
      );
      if (sumBps !== 10000) {
        const diffPct = (remainingPercentBps / 100).toFixed(2).replace(/\.00$/, "");
        return makeFailure(
          remainingPercentBps > 0
            ? `${diffPct}% unallocated — percentages must equal 100%.`
            : `Over by ${Math.abs(remainingPercentBps / 100).toFixed(2).replace(/\.00$/, "")}% — percentages must equal 100%.`,
          { allocatedOriginalByMember: allocatedOrig, remainingPercentBps, splitWithIds }
        );
      }
      break;
    }

    case "exact": {
      if (splitWithIds.length === 0) {
        return makeFailure("Select at least one participant.");
      }
      let sumExact = 0;
      for (const id of splitWithIds) {
        const val = Math.round(input.exactOriginalByMember?.[id] ?? 0);
        if (val < 0) {
          return makeFailure("Exact amounts cannot be negative.");
        }
        allocatedOrig[id] = val;
        sumExact += val;
      }
      const diff = effectiveTotalOriginalMinor - sumExact;
      if (diff !== 0) {
        return makeFailure(
          diff > 0
            ? `${formatMinorMoney(diff, input.originalCurrency)} remaining to allocate.`
            : `Over-allocated by ${formatMinorMoney(-diff, input.originalCurrency)}.`,
          { allocatedOriginalByMember: allocatedOrig, remainingOriginalMinor: diff, splitWithIds }
        );
      }
      break;
    }

    case "shares": {
      if (splitWithIds.length === 0) {
        return makeFailure("Select at least one participant.");
      }
      let totalShares = 0;
      for (const id of splitWithIds) {
        const w = Math.max(0, Number(input.sharesByMember?.[id] ?? 0));
        const milli = Math.round(w * 1000);
        weightSharesMilli[id] = milli;
        totalShares += milli;
      }
      if (totalShares <= 0) {
        return makeFailure("Total shares across participants must be greater than 0.");
      }
      allocatedOrig = allocateProportionalMinor(
        effectiveTotalOriginalMinor,
        splitWithIds.map((id) => ({ id, weight: weightSharesMilli[id] ?? 0 }))
      );
      // Exclude 0-share participants from active splitWithIds while preserving zero record if needed
      splitWithIds = splitWithIds.filter((id) => (weightSharesMilli[id] ?? 0) > 0);
      break;
    }

    case "adjustment": {
      if (splitWithIds.length === 0) {
        return makeFailure("Select at least one participant.");
      }
      let adjSum = 0;
      for (const id of splitWithIds) {
        const adj = Math.round(input.adjustmentOriginalByMember?.[id] ?? 0);
        adjMap[id] = adj;
        adjSum += adj;
      }
      const remainingPool = effectiveTotalOriginalMinor - adjSum;
      const evenPool = allocateSignedEqualMinor(remainingPool, splitWithIds);
      for (const id of splitWithIds) {
        const finalVal = (evenPool[id] ?? 0) + (adjMap[id] ?? 0);
        allocatedOrig[id] = finalVal;
      }
      const negativePerson = splitWithIds.find((id) => (allocatedOrig[id] ?? 0) < 0);
      if (negativePerson) {
        return makeFailure(
          "Adjustments reduce a participant share below 0 — reduce the negative offset or total.",
          { allocatedOriginalByMember: allocatedOrig, splitWithIds }
        );
      }
      const checkSum = Object.values(allocatedOrig).reduce((a, b) => a + b, 0);
      if (checkSum !== effectiveTotalOriginalMinor) {
        return makeFailure("Adjusted amounts must sum to the total expense.", {
          allocatedOriginalByMember: allocatedOrig,
          splitWithIds,
        });
      }
      break;
    }

    case "reimbursement": {
      if (splitWithIds.length === 0) {
        return makeFailure("Select who should reimburse this expense.");
      }
      if (
        input.reimbursementExactOriginalByMember &&
        Object.keys(input.reimbursementExactOriginalByMember).length > 0
      ) {
        let sumExact = 0;
        for (const id of splitWithIds) {
          const val = Math.max(
            0,
            Math.round(input.reimbursementExactOriginalByMember[id] ?? 0)
          );
          allocatedOrig[id] = val;
          sumExact += val;
        }
        const diff = effectiveTotalOriginalMinor - sumExact;
        if (diff !== 0) {
          return makeFailure(
            diff > 0
              ? `${formatMinorMoney(diff, input.originalCurrency)} unallocated across beneficiaries.`
              : `Over-allocated by ${formatMinorMoney(-diff, input.originalCurrency)}.`,
            { allocatedOriginalByMember: allocatedOrig, remainingOriginalMinor: diff, splitWithIds }
          );
        }
      } else {
        allocatedOrig = allocateProportionalMinor(
          effectiveTotalOriginalMinor,
          splitWithIds.map((id) => ({ id, weight: 1 }))
        );
      }
      break;
    }

    case "itemized": {
      if (!itemizedCalc || !itemizedCalc.valid) {
        return makeFailure(itemizedCalc?.error ?? "Check itemized bill lines.", {
          allocatedOriginalByMember: itemizedCalc?.participantTotalsMinor ?? {},
        });
      }
      allocatedOrig = { ...itemizedCalc.participantTotalsMinor };
      splitWithIds = itemizedCalc.participantIds;
      break;
    }
  }

  // Validate payer sum AFTER split calculation so UI still shows split preview!
  if (payersOriginalSum !== effectiveTotalOriginalMinor) {
    return makeFailure(
      payersRemainingOriginalMinor > 0
        ? `Payers short by ${formatMinorMoney(payersRemainingOriginalMinor, input.originalCurrency)}.`
        : `Payers exceed expense by ${formatMinorMoney(-payersRemainingOriginalMinor, input.originalCurrency)}.`,
      {
        allocatedOriginalByMember: allocatedOrig,
        remainingOriginalMinor: payersRemainingOriginalMinor,
        remainingPercentBps,
        splitWithIds,
      }
    );
  }

  // Convert original shares proportionally to trip baseCurrency so sum(shareBaseMinor) === totalBaseMinor strictly
  const nonZeroIds = Object.keys(allocatedOrig).filter((id) => (allocatedOrig[id] ?? 0) > 0);
  const allocatedBase = allocateProportionalMinor(
    totalBaseMinor,
    nonZeroIds.map((id) => ({ id, weight: allocatedOrig[id] ?? 0 }))
  );

  const participantSet = new Set<string>([
    ...input.participantIds,
    ...splitWithIds,
    ...allMemberIds,
  ]);
  const shares: ExpenseParticipantShare[] = [];
  for (const memberId of participantSet) {
    const baseVal = allocatedBase[memberId] ?? 0;
    const origVal = allocatedOrig[memberId] ?? 0;
    const included =
      input.splitMethod === "personal"
        ? memberId === splitWithIds[0]
        : splitWithIds.includes(memberId) || origVal > 0 || baseVal > 0;
    if (!included && input.splitMethod !== "shares") continue;

    shares.push({
      memberId,
      shareMinor: baseVal,
      percentBps:
        input.splitMethod === "percent" ? percentBpsByMember[memberId] : undefined,
      exactMinor:
        input.splitMethod === "exact" ||
        (input.splitMethod === "reimbursement" && Boolean(input.reimbursementExactOriginalByMember))
          ? origVal
          : undefined,
      weightShares:
        input.splitMethod === "shares" ? weightSharesMilli[memberId] : undefined,
      adjustmentMinor:
        input.splitMethod === "adjustment" ? adjMap[memberId] : undefined,
      included: baseVal > 0 || splitWithIds.includes(memberId),
    });
  }

  return {
    valid: true,
    totalOriginalMinor: effectiveTotalOriginalMinor,
    totalBaseMinor,
    payersOriginalSum,
    payersRemainingOriginalMinor: 0,
    payers,
    shares,
    allocatedOriginalByMember: allocatedOrig,
    allocatedBaseByMember: allocatedBase,
    remainingOriginalMinor: 0,
    remainingPercentBps: input.splitMethod === "percent" ? 0 : undefined,
    splitWithIds,
  };
}

export function legacySplitTypeFromMethod(method: SplitMethod): SplitType {
  if (method === "equal") return "equal";
  if (method === "percent") return "custom";
  return "selected";
}

export function normalizeExpenseRecord(
  exp: TripExpense,
  defaultBaseCurrency: CurrencyCode = "INR"
): TripExpense {
  const baseCurrency = exp.baseCurrency ?? defaultBaseCurrency;
  const originalCurrency = exp.originalCurrency ?? baseCurrency;
  const baseMinor =
    exp.baseAmountMinor !== undefined
      ? Math.round(exp.baseAmountMinor)
      : toMinorUnits(exp.amountINR ?? 0, baseCurrency);
  const originalMinor =
    exp.originalAmountMinor !== undefined
      ? Math.round(exp.originalAmountMinor)
      : baseMinor;
  const exchangeRate =
    exp.exchangeRate ?? getDefaultExchangeRate(originalCurrency, baseCurrency);

  let splitMethod: SplitMethod = exp.splitMethod ?? "equal";
  if (!exp.splitMethod) {
    splitMethod = exp.splitType === "custom" ? "percent" : "equal";
  }

  const payers: ExpensePayer[] =
    exp.payers && exp.payers.length > 0
      ? exp.payers
      : [{ memberId: exp.paidById, paidMinor: baseMinor }];

  let shares: ExpenseParticipantShare[] = exp.shares ?? [];
  if (shares.length === 0) {
    const ids = exp.splitWithIds.length > 0 ? exp.splitWithIds : [exp.paidById];
    if (exp.splitType === "custom" && exp.customShares) {
      const weights = ids.map((id) => ({
        id,
        weight: Math.max(0, exp.customShares?.[id] ?? 0),
      }));
      const alloc = allocateProportionalMinor(baseMinor, weights);
      shares = ids.map((id) => ({
        memberId: id,
        shareMinor: alloc[id] ?? 0,
        percentBps: Math.round((exp.customShares?.[id] ?? 0) * 100),
        included: true,
      }));
    } else {
      const alloc = allocateProportionalMinor(
        baseMinor,
        ids.map((id) => ({ id, weight: 1 }))
      );
      shares = ids.map((id) => ({
        memberId: id,
        shareMinor: alloc[id] ?? 0,
        included: true,
      }));
    }
  }

  const primaryPayer = [...payers].sort((a, b) => b.paidMinor - a.paidMinor)[0];

  return {
    ...exp,
    category: normalizeCategoryId(exp.category),
    originalAmountMinor: originalMinor,
    originalCurrency,
    exchangeRate,
    baseCurrency,
    baseAmountMinor: baseMinor,
    paidById: primaryPayer?.memberId ?? exp.paidById,
    payers,
    splitMethod,
    shares,
    splitWithIds: shares.filter((s) => s.included && s.shareMinor >= 0).map((s) => s.memberId),
    isPersonal: exp.isPersonal ?? splitMethod === "personal",
    isPrivate: exp.isPrivate ?? false,
    isReimbursement: exp.isReimbursement ?? splitMethod === "reimbursement",
    version: exp.version ?? 1,
    expenseAt: exp.expenseAt ?? exp.createdAt ?? new Date().toISOString(),
  };
}

export function getExpenseShareMapMinor(exp: TripExpense, baseCurrency: CurrencyCode = "INR"): Record<string, number> {
  const norm = normalizeExpenseRecord(exp, baseCurrency);
  const map: Record<string, number> = {};
  for (const s of norm.shares ?? []) {
    if (s.included) {
      map[s.memberId] = (map[s.memberId] ?? 0) + s.shareMinor;
    }
  }
  return map;
}

export function getExpensePaidMapMinor(exp: TripExpense, baseCurrency: CurrencyCode = "INR"): Record<string, number> {
  const norm = normalizeExpenseRecord(exp, baseCurrency);
  const map: Record<string, number> = {};
  for (const p of norm.payers ?? []) {
    map[p.memberId] = (map[p.memberId] ?? 0) + p.paidMinor;
  }
  return map;
}

export interface SuggestedTransfer {
  key: string;
  from: Traveler;
  to: Traveler;
  amountMinor: number;
  settled: boolean;
}

export interface FinancialLedgerResult {
  baseCurrency: CurrencyCode;
  totalSharedSpentBaseMinor: number;
  totalPersonalSpentBaseMinor: number;
  totalCombinedSpentBaseMinor: number;
  totalSettledBaseMinor: number;
  tripBudgetBaseMinor: number;
  remainingBudgetBaseMinor: number;
  averagePerPersonBaseMinor: number;
  averagePerDayBaseMinor: number;
  paidByMemberBaseMinor: Record<string, number>;
  sharedPaidByMemberBaseMinor: Record<string, number>;
  shareByMemberBaseMinor: Record<string, number>;
  sharedShareByMemberBaseMinor: Record<string, number>;
  personalByMemberBaseMinor: Record<string, number>;
  settlementsSentBaseMinor: Record<string, number>;
  settlementsReceivedBaseMinor: Record<string, number>;
  netByMemberBaseMinor: Record<string, number>;
  selfId: string;
  selfPaidBaseMinor: number;
  selfShareBaseMinor: number;
  selfOwesBaseMinor: number;
  selfOwedBaseMinor: number;
  selfNetBaseMinor: number;
  simplifiedTransfers: SuggestedTransfer[];
  pairwiseTransfers: SuggestedTransfer[];
  reimbursementProgressByExpenseId: Record<
    string,
    { reimbursedMinor: number; totalMinor: number; status: ReimbursementStatus }
  >;
}

export function simplifyDebtsGreedy(
  netByMemberBaseMinor: Record<string, number>,
  members: Traveler[],
  settledTransferKeys?: Record<string, boolean>
): SuggestedTransfer[] {
  const debtors = members
    .map((m) => ({ member: m, amt: -(netByMemberBaseMinor[m.id] ?? 0) }))
    .filter((d) => d.amt > 0)
    .sort((a, b) => b.amt - a.amt || a.member.id.localeCompare(b.member.id));

  const creditors = members
    .map((m) => ({ member: m, amt: netByMemberBaseMinor[m.id] ?? 0 }))
    .filter((c) => c.amt > 0)
    .sort((a, b) => b.amt - a.amt || a.member.id.localeCompare(b.member.id));

  const transfers: SuggestedTransfer[] = [];
  let di = 0;
  let ci = 0;

  while (di < debtors.length && ci < creditors.length) {
    const debtor = debtors[di];
    const creditor = creditors[ci];
    const amount = Math.min(debtor.amt, creditor.amt);
    if (amount > 0) {
      const key = `${debtor.member.id}->${creditor.member.id}`;
      transfers.push({
        key,
        from: debtor.member,
        to: creditor.member,
        amountMinor: amount,
        settled: Boolean(settledTransferKeys?.[key]),
      });
    }
    debtor.amt -= amount;
    creditor.amt -= amount;
    if (debtor.amt <= 0) di += 1;
    if (creditor.amt <= 0) ci += 1;
  }

  return transfers;
}

export function computeRawPairwiseDebts(
  expenses: TripExpense[],
  confirmedSettlements: SettlementRecord[],
  members: Traveler[],
  baseCurrency: CurrencyCode
): SuggestedTransfer[] {
  const pairEdge = new Map<string, number>();
  const addEdge = (fromId: string, toId: string, amt: number) => {
    if (fromId === toId || amt === 0) return;
    const key = fromId < toId ? `${fromId}|${toId}` : `${toId}|${fromId}`;
    const signed = fromId < toId ? amt : -amt;
    pairEdge.set(key, (pairEdge.get(key) ?? 0) + signed);
  };

  for (const rawExp of expenses) {
    const exp = normalizeExpenseRecord(rawExp, baseCurrency);
    if (exp.isPersonal) continue;
    const paidMap = getExpensePaidMapMinor(exp, baseCurrency);
    const shareMap = getExpenseShareMapMinor(exp, baseCurrency);
    const sign = exp.isRefund ? -1 : 1;

    const participantSet = new Set([
      ...Object.keys(paidMap),
      ...Object.keys(shareMap),
    ]);
    const expOverpayers: { id: string; weight: number }[] = [];
    const expUnderpayers: { id: string; amt: number }[] = [];

    for (const id of participantSet) {
      const net = sign * ((paidMap[id] ?? 0) - (shareMap[id] ?? 0));
      if (net > 0) expOverpayers.push({ id, weight: net });
      else if (net < 0) expUnderpayers.push({ id, amt: -net });
    }

    for (const under of expUnderpayers) {
      const splitToOverpayers = allocateProportionalMinor(under.amt, expOverpayers);
      for (const [credId, owedAmt] of Object.entries(splitToOverpayers)) {
        addEdge(under.id, credId, owedAmt);
      }
    }
  }

  for (const s of confirmedSettlements) {
    // Confirmed settlement `from -> to` settles part of `from owes to`, which is reverse edge adjustment
    addEdge(s.toMemberId, s.fromMemberId, s.baseAmountMinor);
  }

  const memberMap = new Map(members.map((m) => [m.id, m]));
  const result: SuggestedTransfer[] = [];

  for (const [key, signedAmt] of pairEdge.entries()) {
    if (signedAmt === 0) continue;
    const [aId, bId] = key.split("|");
    const fromId = signedAmt > 0 ? aId : bId;
    const toId = signedAmt > 0 ? bId : aId;
    const from = memberMap.get(fromId);
    const to = memberMap.get(toId);
    if (!from || !to) continue;
    result.push({
      key: `${fromId}->${toId}`,
      from,
      to,
      amountMinor: Math.abs(signedAmt),
      settled: false,
    });
  }

  return result.sort((a, b) => b.amountMinor - a.amountMinor);
}

/**
 * Full integer-minor-unit ledger calculation across all trip members,
 * multi-currency expenses, reimbursements, and settlements.
 * Always enforces sum(netByMemberBaseMinor) === 0 across all members.
 */
export function computeFinancialLedger(
  trip: Trip,
  preferredSelfId?: string
): FinancialLedgerResult {
  const baseCurrency: CurrencyCode = trip.baseCurrency ?? "INR";
  const members = trip.members;
  const paidByMemberBaseMinor: Record<string, number> = {};
  const sharedPaidByMemberBaseMinor: Record<string, number> = {};
  const shareByMemberBaseMinor: Record<string, number> = {};
  const sharedShareByMemberBaseMinor: Record<string, number> = {};
  const personalByMemberBaseMinor: Record<string, number> = {};
  const settlementsSentBaseMinor: Record<string, number> = {};
  const settlementsReceivedBaseMinor: Record<string, number> = {};

  for (const m of members) {
    paidByMemberBaseMinor[m.id] = 0;
    sharedPaidByMemberBaseMinor[m.id] = 0;
    shareByMemberBaseMinor[m.id] = 0;
    sharedShareByMemberBaseMinor[m.id] = 0;
    personalByMemberBaseMinor[m.id] = 0;
    settlementsSentBaseMinor[m.id] = 0;
    settlementsReceivedBaseMinor[m.id] = 0;
  }

  let totalSharedSpentBaseMinor = 0;
  let totalPersonalSpentBaseMinor = 0;

  const normalizedExpenses = trip.expenses.map((e) =>
    normalizeExpenseRecord(e, baseCurrency)
  );

  for (const exp of normalizedExpenses) {
    const expBaseMinor = exp.baseAmountMinor ?? 0;
    const sign = exp.isRefund ? -1 : 1;
    if (exp.isPersonal) {
      totalPersonalSpentBaseMinor += sign * expBaseMinor;
      const ownerId =
        exp.payers?.[0]?.memberId ?? exp.shares?.[0]?.memberId ?? exp.paidById;
      personalByMemberBaseMinor[ownerId] =
        (personalByMemberBaseMinor[ownerId] ?? 0) + sign * expBaseMinor;
      paidByMemberBaseMinor[ownerId] =
        (paidByMemberBaseMinor[ownerId] ?? 0) + sign * expBaseMinor;
      shareByMemberBaseMinor[ownerId] =
        (shareByMemberBaseMinor[ownerId] ?? 0) + sign * expBaseMinor;
      continue;
    }

    totalSharedSpentBaseMinor += sign * expBaseMinor;
    for (const p of exp.payers ?? []) {
      paidByMemberBaseMinor[p.memberId] =
        (paidByMemberBaseMinor[p.memberId] ?? 0) + sign * p.paidMinor;
      sharedPaidByMemberBaseMinor[p.memberId] =
        (sharedPaidByMemberBaseMinor[p.memberId] ?? 0) + sign * p.paidMinor;
    }
    for (const s of exp.shares ?? []) {
      if (!s.included) continue;
      shareByMemberBaseMinor[s.memberId] =
        (shareByMemberBaseMinor[s.memberId] ?? 0) + sign * s.shareMinor;
      sharedShareByMemberBaseMinor[s.memberId] =
        (sharedShareByMemberBaseMinor[s.memberId] ?? 0) + sign * s.shareMinor;
    }
  }

  const confirmedSettlements = (trip.settlements ?? []).filter(
    isRecordedPayment
  );
  let totalSettledBaseMinor = 0;
  const settlementByReimbursementId: Record<string, number> = {};

  for (const st of confirmedSettlements) {
    const amt = Math.max(0, Math.round(st.baseAmountMinor || 0));
    totalSettledBaseMinor += amt;
    settlementsSentBaseMinor[st.fromMemberId] =
      (settlementsSentBaseMinor[st.fromMemberId] ?? 0) + amt;
    settlementsReceivedBaseMinor[st.toMemberId] =
      (settlementsReceivedBaseMinor[st.toMemberId] ?? 0) + amt;
    if (st.reimbursementExpenseId) {
      settlementByReimbursementId[st.reimbursementExpenseId] =
        (settlementByReimbursementId[st.reimbursementExpenseId] ?? 0) + amt;
    }
  }

  // Backward compatibility if legacy boolean settledTransfers exist WITHOUT modern SettlementRecord entries
  const hasModernSettlements = (trip.settlements?.length ?? 0) > 0;
  const memberIdsAll = new Set([
    ...members.map((m) => m.id),
    ...Object.keys(paidByMemberBaseMinor),
    ...Object.keys(shareByMemberBaseMinor),
  ]);

  const netByMemberBaseMinor: Record<string, number> = {};
  for (const id of memberIdsAll) {
    netByMemberBaseMinor[id] =
      (paidByMemberBaseMinor[id] ?? 0) -
      (shareByMemberBaseMinor[id] ?? 0) +
      (settlementsSentBaseMinor[id] ?? 0) -
      (settlementsReceivedBaseMinor[id] ?? 0);
  }

  if (!hasModernSettlements && trip.settledTransfers) {
    // Only mark suggestion keys when no explicit settlement records exist
    const legacySuggestions = simplifyDebtsGreedy(
      netByMemberBaseMinor,
      members,
      trip.settledTransfers
    );
    for (const tr of legacySuggestions) {
      if (tr.settled) {
        totalSettledBaseMinor += tr.amountMinor;
        settlementsSentBaseMinor[tr.from.id] =
          (settlementsSentBaseMinor[tr.from.id] ?? 0) + tr.amountMinor;
        settlementsReceivedBaseMinor[tr.to.id] =
          (settlementsReceivedBaseMinor[tr.to.id] ?? 0) + tr.amountMinor;
        netByMemberBaseMinor[tr.from.id] += tr.amountMinor;
        netByMemberBaseMinor[tr.to.id] -= tr.amountMinor;
      }
    }
  }

  const reimbursementProgressByExpenseId: FinancialLedgerResult["reimbursementProgressByExpenseId"] =
    {};
  for (const exp of normalizedExpenses) {
    if (!exp.isReimbursement) continue;
    const totalMinor = exp.baseAmountMinor ?? 0;
    const linkedSettled = settlementByReimbursementId[exp.id] ?? exp.reimbursedMinor ?? 0;
    const reimbursedMinor = Math.min(totalMinor, Math.max(0, linkedSettled));
    const status: ReimbursementStatus =
      reimbursedMinor >= totalMinor && totalMinor > 0
        ? "completed"
        : reimbursedMinor > 0
          ? "partially_reimbursed"
          : "requested";
    reimbursementProgressByExpenseId[exp.id] = {
      reimbursedMinor,
      totalMinor,
      status,
    };
  }

  const simplifiedTransfers = simplifyDebtsGreedy(netByMemberBaseMinor, members);
  const pairwiseTransfers = computeRawPairwiseDebts(
    normalizedExpenses,
    confirmedSettlements,
    members,
    baseCurrency
  );

  const selfId =
    preferredSelfId ??
    members.find((m) => m.isSelf)?.id ??
    members[0]?.id ??
    "usr-self";

  const selfNetBaseMinor = netByMemberBaseMinor[selfId] ?? 0;
  const selfPaidBaseMinor = sharedPaidByMemberBaseMinor[selfId] ?? 0;
  const selfShareBaseMinor = sharedShareByMemberBaseMinor[selfId] ?? 0;
  const selfOwesBaseMinor = selfNetBaseMinor < 0 ? Math.abs(selfNetBaseMinor) : 0;
  const selfOwedBaseMinor = selfNetBaseMinor > 0 ? selfNetBaseMinor : 0;

  const tripBudgetBaseMinor = convertMinorUnits(
    toMinorUnits(trip.budgetINR ?? 0, "INR"),
    "INR",
    baseCurrency,
    getDefaultExchangeRate("INR", baseCurrency)
  );
  const activeMembersCount = Math.max(
    1,
    members.filter((m) => m.status !== "left").length
  );
  const dayCount = Math.max(1, trip.days.length);

  return {
    baseCurrency,
    totalSharedSpentBaseMinor,
    totalPersonalSpentBaseMinor,
    totalCombinedSpentBaseMinor: totalSharedSpentBaseMinor + totalPersonalSpentBaseMinor,
    totalSettledBaseMinor,
    tripBudgetBaseMinor,
    remainingBudgetBaseMinor: tripBudgetBaseMinor - totalSharedSpentBaseMinor,
    averagePerPersonBaseMinor: Math.round(totalSharedSpentBaseMinor / activeMembersCount),
    averagePerDayBaseMinor: Math.round(totalSharedSpentBaseMinor / dayCount),
    paidByMemberBaseMinor,
    sharedPaidByMemberBaseMinor,
    shareByMemberBaseMinor,
    sharedShareByMemberBaseMinor,
    personalByMemberBaseMinor,
    settlementsSentBaseMinor,
    settlementsReceivedBaseMinor,
    netByMemberBaseMinor,
    selfId,
    selfPaidBaseMinor,
    selfShareBaseMinor,
    selfOwesBaseMinor,
    selfOwedBaseMinor,
    selfNetBaseMinor,
    simplifiedTransfers,
    pairwiseTransfers,
    reimbursementProgressByExpenseId,
  };
}

/**
 * Computes how an individual expense impacts the current user (`you lent` / `you owe` / `personal`).
 */
export function getSelfExpenseDeltaMinor(
  expense: TripExpense,
  selfMemberId: string,
  baseCurrency: CurrencyCode
): {
  paidMinor: number;
  shareMinor: number;
  netMinor: number;
  involved: boolean;
} {
  const norm = normalizeExpenseRecord(expense, baseCurrency);
  const sign = norm.isRefund ? -1 : 1;
  const paidMinor = (norm.payers ?? [])
    .filter((p) => p.memberId === selfMemberId)
    .reduce((acc, p) => acc + p.paidMinor, 0);
  const shareMinor = (norm.shares ?? [])
    .filter((s) => s.included && s.memberId === selfMemberId)
    .reduce((acc, s) => acc + s.shareMinor, 0);
  return {
    paidMinor,
    shareMinor,
    netMinor: sign * (paidMinor - shareMinor),
    involved: paidMinor > 0 || shareMinor > 0 || (norm.shares ?? []).some((s) => s.included && s.memberId === selfMemberId),
  };
}

export interface BilateralExpenseItem {
  expense: TripExpense;
  deltaFromAToBMinor: number;
}

export interface BilateralBreakdown {
  /** Positive means `otherId` owes `selfId`; negative means `selfId` owes `otherId`. */
  expenseNetMinor: number;
  confirmedSettlementNetMinor: number;
  netBalanceMinor: number;
  sharedExpenses: BilateralExpenseItem[];
  settlements: SettlementRecord[];
}

/**
 * Computes the exact bilateral financial relationship between two trip members
 * from shared expenses and explicit settlement history (independent of debt simplification).
 */
export function computeBilateralBreakdown(
  trip: Trip,
  selfId: string,
  otherId: string
): BilateralBreakdown {
  const baseCurrency = trip.baseCurrency ?? "INR";
  const sharedExpenses: BilateralExpenseItem[] = [];
  let expenseNetMinor = 0;

  for (const rawExp of trip.expenses ?? []) {
    const exp = normalizeExpenseRecord(rawExp, baseCurrency);
    if (exp.isPersonal) continue;
    const sign = exp.isRefund ? -1 : 1;
    const paidMap = getExpensePaidMapMinor(exp, baseCurrency);
    const shareMap = getExpenseShareMapMinor(exp, baseCurrency);

    const participantSet = new Set([...Object.keys(paidMap), ...Object.keys(shareMap)]);
    const overpayers: { id: string; weight: number }[] = [];
    const underpayers: { id: string; amt: number }[] = [];
    for (const id of participantSet) {
      const net = sign * ((paidMap[id] ?? 0) - (shareMap[id] ?? 0));
      if (net > 0) overpayers.push({ id, weight: net });
      else if (net < 0) underpayers.push({ id, amt: -net });
    }

    let deltaAToB = 0;
    for (const under of underpayers) {
      const split = allocateProportionalMinor(under.amt, overpayers);
      if (under.id === otherId && (split[selfId] ?? 0) > 0) {
        deltaAToB += split[selfId] ?? 0;
      }
      if (under.id === selfId && (split[otherId] ?? 0) > 0) {
        deltaAToB -= split[otherId] ?? 0;
      }
    }

    const involvesBoth =
      deltaAToB !== 0 ||
      ((paidMap[selfId] ?? 0) > 0 && (shareMap[otherId] ?? 0) > 0) ||
      ((paidMap[otherId] ?? 0) > 0 && (shareMap[selfId] ?? 0) > 0);
    if (involvesBoth) {
      sharedExpenses.push({ expense: exp, deltaFromAToBMinor: deltaAToB });
      expenseNetMinor += deltaAToB;
    }
  }

  const relatedSettlements = (trip.settlements ?? []).filter(
    (s) =>
      (s.fromMemberId === selfId && s.toMemberId === otherId) ||
      (s.fromMemberId === otherId && s.toMemberId === selfId)
  );
  let confirmedSettlementNetMinor = 0;
  for (const st of relatedSettlements) {
    if (isRecordedPayment(st)) {
      confirmedSettlementNetMinor +=
        st.fromMemberId === selfId ? st.baseAmountMinor : -st.baseAmountMinor;
    }
  }

  return {
    expenseNetMinor,
    confirmedSettlementNetMinor,
    netBalanceMinor: expenseNetMinor + confirmedSettlementNetMinor,
    sharedExpenses,
    settlements: relatedSettlements,
  };
}

/**
 * Formats a clean shareable split breakdown text for copying or messaging to trip members.
 */
export function buildExpenseShareSummaryText(
  expense: TripExpense,
  trip: Trip,
  categoryLabel?: string
): string {
  const baseCurrency = trip.baseCurrency ?? "INR";
  const norm = normalizeExpenseRecord(expense, baseCurrency);
  const memberName = (id: string) =>
    trip.members.find((m) => m.id === id)?.name ?? "Traveler";

  const totalText = formatMinorMoney(norm.baseAmountMinor ?? 0, baseCurrency);
  const origNote =
    norm.originalCurrency &&
    norm.originalCurrency !== baseCurrency &&
    norm.originalAmountMinor !== undefined
      ? ` (${formatMinorMoney(norm.originalAmountMinor, norm.originalCurrency)})`
      : "";

  const paidLines = (norm.payers ?? []).map(
    (p) => `${memberName(p.memberId)} paid ${formatMinorMoney(p.paidMinor, baseCurrency)}`
  );
  const shareLines = (norm.shares ?? [])
    .filter((s) => s.included)
    .map(
      (s) =>
        `${memberName(s.memberId)}: ${formatMinorMoney(s.shareMinor, baseCurrency)}`
    );

  const methodLabel = norm.splitMethod ?? "equal";
  const parts = [
    `${norm.title} — ${totalText}${origNote}${categoryLabel ? ` [${categoryLabel}]` : ""}`,
    `Split (${methodLabel}) · Day ${norm.dayNumber}`,
    `Paid: ${paidLines.join(", ")}`,
    `Shares: ${shareLines.join(" · ")}`,
  ];
  if (norm.notes?.trim()) {
    parts.push(`Note: ${norm.notes.trim()}`);
  }
  return parts.join("\n");
}

/**
 * Filters private personal expenses and private receipts when serving data to another user.
 */
export function filterTripForRequester(
  trip: Trip,
  requesterUsernameOrId?: string | null
): Trip {
  if (!requesterUsernameOrId) {
    // Public / anonymous fetch removes private personal expenses unless creator matches
    return {
      ...trip,
      expenses: trip.expenses.filter((e) => !e.isPrivate),
    };
  }
  const reqLower = requesterUsernameOrId.toLowerCase();
  const matchingMemberIds = new Set(
    trip.members
      .filter(
        (m) =>
          m.id.toLowerCase() === reqLower ||
          (m.username && m.username.toLowerCase() === reqLower) ||
          (!m.username && m.name.toLowerCase() === reqLower)
      )
      .map((m) => m.id)
  );

  return {
    ...trip,
    expenses: trip.expenses.filter((e) => {
      if (!e.isPrivate) return true;
      if (e.createdById && (e.createdById.toLowerCase() === reqLower || matchingMemberIds.has(e.createdById))) {
        return true;
      }
      return matchingMemberIds.has(e.paidById);
    }),
  };
}

export function mergeTripCategories(
  predefined: ExpenseCategoryMeta[],
  custom?: ExpenseCategoryMeta[]
): ExpenseCategoryMeta[] {
  const seen = new Set(predefined.map((c) => c.id));
  const merged = [...predefined];
  for (const c of custom ?? []) {
    if (!seen.has(c.id)) {
      seen.add(c.id);
      merged.push({ ...c, isCustom: true });
    }
  }
  return merged;
}

/**
 * Resolves a user's RBAC role within a trip (`owner` vs `member` vs `null` non-member).
 * Matches strictly by `username` or member `id` (never display-name alone on cloud accounts).
 */
export function resolveTripRole(
  trip: Trip,
  requesterUsernameOrId?: string | null
): "owner" | "member" | null {
  if (!requesterUsernameOrId) return null;
  const q = requesterUsernameOrId.trim().toLowerCase();
  if (!q) return null;

  if (trip.ownerUsername && trip.ownerUsername.trim().toLowerCase() === q) {
    return "owner";
  }

  const matched = trip.members.find(
    (m) =>
      m.status !== "left" &&
      (m.username?.toLowerCase() === q ||
        m.id.toLowerCase() === q ||
        (!m.username && m.name.toLowerCase() === q))
  );
  if (!matched) {
    if (!trip.ownerUsername && q !== "local") {
      const legacySelf = trip.members.find((m) => m.isSelf && !m.username);
      if (legacySelf && legacySelf.name.toLowerCase() === q) return "owner";
    }
    return null;
  }

  if (matched.role === "owner") return "owner";
  if (matched.role === "member") return "member";
  if (trip.ownerMemberId && matched.id === trip.ownerMemberId) return "owner";
  if (!trip.ownerUsername && !trip.ownerMemberId && matched.isSelf) return "owner";
  return "member";
}

export function isTripOwner(
  trip: Trip | null | undefined,
  requesterUsernameOrId?: string | null
): boolean {
  if (!trip) return false;
  return resolveTripRole(trip, requesterUsernameOrId) === "owner";
}
