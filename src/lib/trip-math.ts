import { CURRENCIES, EXPENSE_CATEGORIES } from "@/data/constants";
import type { CurrencyCode, ExpenseCategoryId, Traveler, Trip, TripExpense } from "@/types/trip";

export function getTodayISO(): string {
  return new Date().toISOString().slice(0, 10);
}

export function initialsOf(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "TR";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

export function convertINR(amountINR: number, currency: CurrencyCode): number {
  return Math.round(amountINR * CURRENCIES[currency].rateFromINR);
}

export function toINR(amountInCurrency: number, currency: CurrencyCode): number {
  const rate = CURRENCIES[currency].rateFromINR;
  return rate > 0 ? Math.round(amountInCurrency / rate) : Math.round(amountInCurrency);
}

export function getCurrencyFormatOptions(currency: CurrencyCode): Intl.NumberFormatOptions {
  const cfg = CURRENCIES[currency];
  return {
    style: "currency",
    currency: cfg.code,
    maximumFractionDigits: cfg.maxFractionDigits,
  };
}

export function formatMoney(amountINR: number, currency: CurrencyCode): string {
  const cfg = CURRENCIES[currency];
  const converted = convertINR(amountINR, currency);
  return new Intl.NumberFormat(cfg.locale, {
    style: "currency",
    currency: cfg.code,
    maximumFractionDigits: cfg.maxFractionDigits,
  }).format(converted);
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

export function daysUntilTrip(startISO: string, refISO = getTodayISO()): number {
  const start = new Date(`${startISO}T00:00:00`);
  const ref = new Date(`${refISO}T00:00:00`);
  const diff = Math.round((start.getTime() - ref.getTime()) / (1000 * 60 * 60 * 24));
  return Math.max(0, diff);
}

export function getExpenseShares(expense: TripExpense): Record<string, number> {
  const shares: Record<string, number> = {};
  const ids = expense.splitWithIds.length > 0 ? expense.splitWithIds : [expense.paidById];
  if (expense.splitType === "custom" && expense.customShares) {
    for (const id of ids) {
      const pct = expense.customShares[id] ?? 0;
      shares[id] = (expense.amountINR * pct) / 100;
    }
    return shares;
  }
  const each = expense.amountINR / ids.length;
  for (const id of ids) {
    shares[id] = each;
  }
  return shares;
}

export interface SettlementTransfer {
  key: string;
  from: Traveler;
  to: Traveler;
  amountINR: number;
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
  const paidByMemberINR: Record<string, number> = {};
  const owedByMemberINR: Record<string, number> = {};

  for (const m of trip.members) {
    paidByMemberINR[m.id] = 0;
    owedByMemberINR[m.id] = 0;
  }

  let totalSpentINR = 0;
  for (const exp of trip.expenses) {
    totalSpentINR += exp.amountINR;
    paidByMemberINR[exp.paidById] = (paidByMemberINR[exp.paidById] ?? 0) + exp.amountINR;
    const shares = getExpenseShares(exp);
    for (const [memberId, share] of Object.entries(shares)) {
      owedByMemberINR[memberId] = (owedByMemberINR[memberId] ?? 0) + share;
    }
  }

  const netByMemberINR: Record<string, number> = {};
  for (const m of trip.members) {
    netByMemberINR[m.id] = Math.round((paidByMemberINR[m.id] ?? 0) - (owedByMemberINR[m.id] ?? 0));
  }

  const debtors = trip.members
    .map((m) => ({ member: m, amt: -(netByMemberINR[m.id] ?? 0) }))
    .filter((d) => d.amt > 1)
    .sort((a, b) => b.amt - a.amt);

  const creditors = trip.members
    .map((m) => ({ member: m, amt: netByMemberINR[m.id] ?? 0 }))
    .filter((c) => c.amt > 1)
    .sort((a, b) => b.amt - a.amt);

  const transfers: SettlementTransfer[] = [];
  let di = 0;
  let ci = 0;
  while (di < debtors.length && ci < creditors.length) {
    const debtor = debtors[di];
    const creditor = creditors[ci];
    const amount = Math.round(Math.min(debtor.amt, creditor.amt));
    if (amount > 0) {
      const key = `${debtor.member.id}->${creditor.member.id}`;
      transfers.push({
        key,
        from: debtor.member,
        to: creditor.member,
        amountINR: amount,
        settled: Boolean(trip.settledTransfers[key]),
      });
    }
    debtor.amt -= amount;
    creditor.amt -= amount;
    if (debtor.amt <= 1) di += 1;
    if (creditor.amt <= 1) ci += 1;
  }

  const selfId = trip.members.find((m) => m.isSelf)?.id ?? trip.members[0]?.id ?? "self";
  const youOweINR = transfers
    .filter((t) => !t.settled && t.from.id === selfId)
    .reduce((acc, t) => acc + t.amountINR, 0);
  const getBackINR = transfers
    .filter((t) => !t.settled && t.to.id === selfId)
    .reduce((acc, t) => acc + t.amountINR, 0);

  return {
    totalSpentINR,
    remainingINR: trip.budgetINR - totalSpentINR,
    paidByMemberINR,
    netByMemberINR,
    selfPaidINR: Math.round(paidByMemberINR[selfId] ?? 0),
    selfShareINR: Math.round(owedByMemberINR[selfId] ?? 0),
    youOweINR,
    getBackINR,
    selfNetINR: getBackINR - youOweINR,
    transfers,
  };
}

export function computeCategoryBreakdown(trip: Trip, currency: CurrencyCode) {
  const map = new Map<ExpenseCategoryId, { totalINR: number; subs: Map<string, number> }>();
  for (const cat of EXPENSE_CATEGORIES) {
    map.set(cat.id, { totalINR: 0, subs: new Map() });
  }
  for (const exp of trip.expenses) {
    const entry = map.get(exp.category) ?? { totalINR: 0, subs: new Map() };
    entry.totalINR += exp.amountINR;
    entry.subs.set(exp.subCategory, (entry.subs.get(exp.subCategory) ?? 0) + exp.amountINR);
    map.set(exp.category, entry);
  }

  return EXPENSE_CATEGORIES.map((cat) => {
    const data = map.get(cat.id)!;
    const children = Array.from(data.subs.entries()).map(([subLabel, val]) => ({
      id: `${cat.id}-${subLabel.toLowerCase().replace(/\s+/g, "-")}`,
      label: subLabel,
      value: convertINR(val, currency),
    }));
    return {
      id: cat.id,
      label: cat.label,
      value: convertINR(data.totalINR, currency),
      rawINR: data.totalINR,
      children,
    };
  }).filter((c) => c.value > 0);
}
