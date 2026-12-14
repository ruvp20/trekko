import { CURRENCIES, EXPENSE_CATEGORIES, LEGACY_CATEGORY_MAP } from "@/data/constants";
import {
  computeFinancialLedger,
  convertMinorUnits,
  fromMinorUnits,
  getDefaultExchangeRate,
  mergeTripCategories,
  normalizeCategoryId,
  normalizeExpenseRecord,
  toMinorUnits,
} from "@/lib/expense-engine";
import type {
  CurrencyCode,
  ExpenseCategoryMeta,
  Traveler,
  Trip,
  TripExpense,
} from "@/types/trip";

export function formatLocalDateISO(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function getTodayISO(): string {
  return formatLocalDateISO(new Date());
}

export function initialsOf(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "TR";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

export function convertINR(amountINR: number, currency: CurrencyCode): number {
  const val = amountINR * CURRENCIES[currency].rateFromINR;
  return CURRENCIES[currency].minorDigits === 0 ? Math.round(val) : Number(val.toFixed(2));
}

export function toINR(amountInCurrency: number, currency: CurrencyCode): number {
  const rate = CURRENCIES[currency].rateFromINR;
  return rate > 0 ? Math.round(amountInCurrency / rate) : Math.round(amountInCurrency);
}

export function getCurrencyFormatOptions(
  currency: CurrencyCode,
  includeDecimals = false
): Intl.NumberFormatOptions {
  const cfg = CURRENCIES[currency];
  return {
    style: "currency",
    currency: cfg.code,
    minimumFractionDigits: includeDecimals ? cfg.minorDigits : 0,
    maximumFractionDigits: includeDecimals ? cfg.maxFractionDigits : 0,
  };
}

export function formatMoney(amountINR: number, currency: CurrencyCode): string {
  const cfg = CURRENCIES[currency];
  const converted = convertINR(amountINR, currency);
  const hasFraction = Math.abs(converted - Math.round(converted)) >= 0.005;
  return new Intl.NumberFormat(cfg.locale, {
    style: "currency",
    currency: cfg.code,
    minimumFractionDigits: hasFraction ? cfg.minorDigits : 0,
    maximumFractionDigits: hasFraction ? cfg.maxFractionDigits : 0,
  }).format(converted);
}

export function formatTripMoneyMinor(
  amountMinor: number,
  tripBaseCurrency: CurrencyCode,
  displayCurrency: CurrencyCode,
  options?: { signed?: boolean }
): string {
  const targetMinor =
    tripBaseCurrency === displayCurrency
      ? Math.round(amountMinor)
      : convertMinorUnits(
          amountMinor,
          tripBaseCurrency,
          displayCurrency,
          getDefaultExchangeRate(tripBaseCurrency, displayCurrency)
        );
  const cfg = CURRENCIES[displayCurrency];
  const major = fromMinorUnits(Math.abs(targetMinor), displayCurrency);
  const factor = 10 ** cfg.minorDigits;
  const hasFraction = cfg.minorDigits > 0 && Math.abs(targetMinor) % factor !== 0;
  const formatted = new Intl.NumberFormat(cfg.locale, {
    style: "currency",
    currency: cfg.code,
    minimumFractionDigits: hasFraction ? cfg.minorDigits : 0,
    maximumFractionDigits: hasFraction ? cfg.maxFractionDigits : 0,
  }).format(major);

  if (options?.signed) {
    if (targetMinor > 0) return `+${formatted}`;
    if (targetMinor < 0) return `−${formatted}`;
  } else if (targetMinor < 0) {
    return `−${formatted}`;
  }
  return formatted;
}

export function toDisplayMajorFromBaseMinor(
  amountMinor: number,
  tripBaseCurrency: CurrencyCode,
  displayCurrency: CurrencyCode
): number {
  const targetMinor =
    tripBaseCurrency === displayCurrency
      ? Math.round(amountMinor)
      : convertMinorUnits(
          amountMinor,
          tripBaseCurrency,
          displayCurrency,
          getDefaultExchangeRate(tripBaseCurrency, displayCurrency)
        );
  return fromMinorUnits(targetMinor, displayCurrency);
}

export function formatTripDateSpan(startISO: string, endISO: string): string {
  const s = new Date(`${startISO}T12:00:00`);
  const e = new Date(`${endISO}T12:00:00`);
  if (Number.isNaN(s.getTime()) || Number.isNaN(e.getTime())) return startISO;
  const sameMonth = s.getMonth() === e.getMonth() && s.getFullYear() === e.getFullYear();
  const sDay = s.getDate();
  const eDay = e.getDate();
  const eMonth = e.toLocaleDateString("en-GB", { month: "short" });
  const year = e.getFullYear();
  if (sameMonth) {
    return `${sDay}–${eDay} ${eMonth} ${year}`;
  }
  const sMonth = s.toLocaleDateString("en-GB", { month: "short" });
  return `${sDay} ${sMonth} – ${eDay} ${eMonth} ${year}`;
}

export function formatExpenseDateTime(iso?: string, fallback?: string): {
  dateGroupKey: string;
  dateGroupLabel: string;
  monthShort: string;
  dayNum: string;
  timeShort: string;
} {
  if (!iso) {
    return {
      dateGroupKey: "recent",
      dateGroupLabel: "Recent",
      monthShort: "NOW",
      dayNum: "•",
      timeShort: fallback || "Just now",
    };
  }
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) {
    return {
      dateGroupKey: "recent",
      dateGroupLabel: fallback || "Recent",
      monthShort: "NOW",
      dayNum: "•",
      timeShort: fallback || "",
    };
  }
  const key = formatLocalDateISO(parsed);
  const monthShort = parsed.toLocaleDateString("en-US", { month: "short" }).toUpperCase();
  const dayNum = String(parsed.getDate());
  const dateGroupLabel = parsed.toLocaleDateString("en-GB", {
    weekday: "short",
    day: "numeric",
    month: "short",
    year: "numeric",
  });
  const timeShort = parsed.toLocaleTimeString("en-US", {
    hour: "2-digit",
    minute: "2-digit",
  });
  return {
    dateGroupKey: key,
    dateGroupLabel,
    monthShort,
    dayNum,
    timeShort,
  };
}

export function daysUntilTrip(startISO: string, refISO = getTodayISO()): number {
  const start = new Date(`${startISO}T00:00:00`);
  const ref = new Date(`${refISO}T00:00:00`);
  const diff = Math.round((start.getTime() - ref.getTime()) / (1000 * 60 * 60 * 24));
  return Math.max(0, diff);
}

export function getExpenseShares(expense: TripExpense): Record<string, number> {
  const norm = normalizeExpenseRecord(expense, expense.baseCurrency ?? "INR");
  const out: Record<string, number> = {};
  for (const s of norm.shares ?? []) {
    if (s.included) {
      out[s.memberId] = fromMinorUnits(s.shareMinor, norm.baseCurrency ?? "INR");
    }
  }
  return out;
}

export function resolveCategoryMeta(
  categoryId: string,
  customCategories?: ExpenseCategoryMeta[]
): ExpenseCategoryMeta {
  const normalizedId = LEGACY_CATEGORY_MAP[categoryId] ?? categoryId;
  const all = mergeTripCategories(EXPENSE_CATEGORIES, customCategories);
  return (
    all.find((c) => c.id === normalizedId) ??
    all.find((c) => c.id === categoryId) ?? {
      id: normalizedId,
      label: categoryId,
      defaultSub: "Expense",
      iconKey: "sparkles",
    }
  );
}

export interface SettlementTransfer {
  key: string;
  from: Traveler;
  to: Traveler;
  amountINR: number;
  amountMinor: number;
  settled: boolean;
}

export interface GroupLedgerSummary {
  totalSpentINR: number;
  remainingINR: number;
  paidByMemberINR: Record<string, number>;
  netByMemberINR: Record<string, number>;
  selfPaidINR: number;
  selfShareINR: number;
  youOweINR: number;
  getBackINR: number;
  selfNetINR: number;
  transfers: SettlementTransfer[];
}

export function computeGroupLedger(trip: Trip): GroupLedgerSummary {
  const engine = computeFinancialLedger(trip);
  const base = engine.baseCurrency;
  const toINRMajor = (minor: number) =>
    Math.round(
      fromMinorUnits(
        convertMinorUnits(minor, base, "INR", getDefaultExchangeRate(base, "INR")),
        "INR"
      )
    );

  const paidByMemberINR: Record<string, number> = {};
  const netByMemberINR: Record<string, number> = {};
  for (const m of trip.members) {
    paidByMemberINR[m.id] = toINRMajor(engine.sharedPaidByMemberBaseMinor[m.id] ?? 0);
    netByMemberINR[m.id] = toINRMajor(engine.netByMemberBaseMinor[m.id] ?? 0);
  }

  return {
    totalSpentINR: toINRMajor(engine.totalSharedSpentBaseMinor),
    remainingINR: toINRMajor(engine.remainingBudgetBaseMinor),
    paidByMemberINR,
    netByMemberINR,
    selfPaidINR: toINRMajor(engine.selfPaidBaseMinor),
    selfShareINR: toINRMajor(engine.selfShareBaseMinor),
    youOweINR: toINRMajor(engine.selfOwesBaseMinor),
    getBackINR: toINRMajor(engine.selfOwedBaseMinor),
    selfNetINR: toINRMajor(engine.selfNetBaseMinor),
    transfers: engine.simplifiedTransfers.map((tr) => ({
      key: tr.key,
      from: tr.from,
      to: tr.to,
      amountINR: toINRMajor(tr.amountMinor),
      amountMinor: tr.amountMinor,
      settled: tr.settled,
    })),
  };
}

export function computeCategoryBreakdown(trip: Trip, currency: CurrencyCode) {
  const allCats = mergeTripCategories(EXPENSE_CATEGORIES, trip.customCategories);
  const baseCurrency = trip.baseCurrency ?? "INR";
  const map = new Map<string, { totalBaseMinor: number; subs: Map<string, number> }>();

  for (const cat of allCats) {
    map.set(cat.id, { totalBaseMinor: 0, subs: new Map() });
  }

  for (const raw of trip.expenses) {
    const exp = normalizeExpenseRecord(raw, baseCurrency);
    if (exp.isPersonal) continue;
    const catId = normalizeCategoryId(exp.category);
    const entry = map.get(catId) ?? { totalBaseMinor: 0, subs: new Map() };
    const amt = exp.baseAmountMinor ?? toMinorUnits(exp.amountINR, baseCurrency);
    entry.totalBaseMinor += amt;
    const subKey = exp.subCategory || "General";
    entry.subs.set(subKey, (entry.subs.get(subKey) ?? 0) + amt);
    map.set(catId, entry);
  }

  return allCats
    .map((cat) => {
      const data = map.get(cat.id)!;
      const value = Math.round(toDisplayMajorFromBaseMinor(data.totalBaseMinor, baseCurrency, currency));
      const children = Array.from(data.subs.entries()).map(([subLabel, val]) => ({
        id: `${cat.id}-${subLabel.toLowerCase().replace(/\s+/g, "-")}`,
        label: subLabel,
        value: Math.round(toDisplayMajorFromBaseMinor(val, baseCurrency, currency)),
      }));
      return {
        id: cat.id,
        label: cat.label,
        value,
        rawBaseMinor: data.totalBaseMinor,
        rawINR: Math.round(toDisplayMajorFromBaseMinor(data.totalBaseMinor, baseCurrency, "INR")),
        children,
      };
    })
    .filter((c) => c.rawBaseMinor > 0 && c.value > 0);
}

/** Returns unique active (non-left) members for display counts and avatar groups. */
export function getActiveTripMembers(trip: Pick<Trip, "members">): Traveler[] {
  const seenUsernames = new Set<string>();
  const seenIds = new Set<string>();
  const active: Traveler[] = [];

  for (const m of trip.members ?? []) {
    if (m.status === "left") continue;
    if (seenIds.has(m.id)) continue;
    const uname = m.username?.trim().toLowerCase();
    if (uname && seenUsernames.has(uname)) continue;
    seenIds.add(m.id);
    if (uname) seenUsernames.add(uname);
    active.push(m);
  }

  return active;
}
