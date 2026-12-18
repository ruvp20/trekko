import { EXPENSE_CATEGORIES } from "@/data/constants";
import {
  computeFinancialLedger,
  isRecordedPayment,
  formatMinorMoney,
  getExpensePaidMapMinor,
  getExpenseShareMapMinor,
  mergeTripCategories,
  normalizeExpenseRecord,
} from "@/lib/expense-engine";
import { formatTripDateSpan } from "@/lib/trip-math";
import type { Trip } from "@/types/trip";

function csvCell(value: unknown): string {
  const s = String(value ?? "").replace(/\r?\n/g, " ");
  if (/[",]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

export function buildTripExpensesCsv(trip: Trip): string {
  const ledger = computeFinancialLedger(trip);
  const base = ledger.baseCurrency;
  const allCats = mergeTripCategories(EXPENSE_CATEGORIES, trip.customCategories);
  const catLabel = (id: string) => allCats.find((c) => c.id === id)?.label ?? id;
  const memberName = (id: string) =>
    trip.members.find((m) => m.id === id)?.name ?? id;

  const lines: string[] = [];

  // 1. Trip Information
  lines.push(["Section", "Field", "Value"].map(csvCell).join(","));
  lines.push(["Trip", "Name", trip.name].map(csvCell).join(","));
  lines.push(["Trip", "Destination", trip.destination].map(csvCell).join(","));
  lines.push(["Trip", "Dates", formatTripDateSpan(trip.startDate, trip.endDate)].map(csvCell).join(","));
  lines.push(["Trip", "Invite Code", trip.joinCode].map(csvCell).join(","));
  lines.push(["Trip", "Accounting Currency", base].map(csvCell).join(","));
  lines.push(["Trip", "Trip Budget", formatMinorMoney(ledger.tripBudgetBaseMinor, base)].map(csvCell).join(","));
  lines.push(["Trip", "Shared Expenses Total", formatMinorMoney(ledger.totalSharedSpentBaseMinor, base)].map(csvCell).join(","));
  lines.push(["Trip", "Remaining Budget", formatMinorMoney(ledger.remainingBudgetBaseMinor, base)].map(csvCell).join(","));
  lines.push("");

  // 2. Members & Balances
  lines.push(
    [
      "Member",
      "Status",
      "Total Paid",
      "Total Share",
      "Settlements Sent",
      "Settlements Received",
      "Net Balance",
    ]
      .map(csvCell)
      .join(",")
  );
  for (const m of trip.members) {
    lines.push(
      [
        m.name,
        m.status === "left" ? "Left trip" : "Active",
        formatMinorMoney(ledger.paidByMemberBaseMinor[m.id] ?? 0, base),
        formatMinorMoney(ledger.shareByMemberBaseMinor[m.id] ?? 0, base),
        formatMinorMoney(ledger.settlementsSentBaseMinor[m.id] ?? 0, base),
        formatMinorMoney(ledger.settlementsReceivedBaseMinor[m.id] ?? 0, base),
        formatMinorMoney(ledger.netByMemberBaseMinor[m.id] ?? 0, base, { signed: true }),
      ]
        .map(csvCell)
        .join(",")
    );
  }
  lines.push("");

  // 3. Expense History with per-member Payers & Shares
  lines.push(
    [
      "Expense Date",
      "Day",
      "Title",
      "Category",
      "Split Method",
      "Original Amount",
      "Original Currency",
      "Exchange Rate",
      `Base Amount (${base})`,
      "Payers",
      "Member Shares",
      "Personal",
      "Private",
      "Reimbursement Status",
      "Location",
      "Notes",
    ]
      .map(csvCell)
      .join(",")
  );

  const visibleExpenses = trip.expenses.filter(
    (e) => !e.isPrivate || e.createdById === ledger.selfId || e.paidById === ledger.selfId
  );

  for (const raw of visibleExpenses) {
    const exp = normalizeExpenseRecord(raw, base);
    const paidMap = getExpensePaidMapMinor(exp, base);
    const shareMap = getExpenseShareMapMinor(exp, base);
    const payersText = Object.entries(paidMap)
      .map(([id, amt]) => `${memberName(id)}: ${formatMinorMoney(amt, base)}`)
      .join(" | ");
    const sharesText = Object.entries(shareMap)
      .map(([id, amt]) => `${memberName(id)}: ${formatMinorMoney(amt, base)}`)
      .join(" | ");

    lines.push(
      [
        exp.expenseAt ?? exp.dateLabel,
        `Day ${exp.dayNumber}`,
        exp.title,
        catLabel(exp.category),
        exp.splitMethod ?? "equal",
        formatMinorMoney(exp.originalAmountMinor ?? 0, exp.originalCurrency ?? base),
        exp.originalCurrency ?? base,
        exp.exchangeRate ?? 1,
        formatMinorMoney(exp.baseAmountMinor ?? 0, base),
        payersText,
        sharesText,
        exp.isPersonal ? "Yes" : "No",
        exp.isPrivate ? "Yes" : "No",
        exp.reimbursementStatus ?? "",
        exp.location ?? "",
        exp.notes ?? "",
      ]
        .map(csvCell)
        .join(",")
    );
  }
  lines.push("");

  // 4. Category Breakdown
  const catTotals = new Map<string, number>();
  for (const raw of visibleExpenses) {
    const exp = normalizeExpenseRecord(raw, base);
    if (exp.isPersonal) continue;
    const key = catLabel(exp.category);
    const sign = exp.isRefund ? -1 : 1;
    catTotals.set(key, (catTotals.get(key) ?? 0) + sign * (exp.baseAmountMinor ?? 0));
  }
  lines.push(["Category", `Shared Total (${base})`].map(csvCell).join(","));
  for (const [label, amt] of catTotals.entries()) {
    lines.push([label, formatMinorMoney(amt, base)].map(csvCell).join(","));
  }
  lines.push("");

  // 5. Settlement History
  lines.push(
    ["Settled At", "From", "To", "Amount", "Method", "Status", "Reference", "Notes"]
      .map(csvCell)
      .join(",")
  );
  for (const st of trip.settlements ?? []) {
    lines.push(
      [
        st.settledAt,
        memberName(st.fromMemberId),
        memberName(st.toMemberId),
        formatMinorMoney(st.baseAmountMinor, base),
        st.method.toUpperCase(),
        isRecordedPayment(st)
          ? "Recorded"
          : st.status === "rejected"
            ? "Rejected"
            : st.status === "cancelled"
              ? "Cancelled"
              : st.status === "reversed"
                ? "Reversed"
                : "Recorded",
        st.referenceId ?? "",
        st.notes ?? "",
      ]
        .map(csvCell)
        .join(",")
    );
  }

  return lines.join("\n");
}

export function downloadTripExpensesCsv(trip: Trip): void {
  const csv = buildTripExpensesCsv(trip);
  const slug = trip.name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "trip";
  const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `trekko-${slug}-expenses.csv`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function esc(value: unknown): string {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export function buildPrintableExpenseHtml(trip: Trip): string {
  const ledger = computeFinancialLedger(trip);
  const base = ledger.baseCurrency;
  const allCats = mergeTripCategories(EXPENSE_CATEGORIES, trip.customCategories);
  const catLabel = (id: string) => allCats.find((c) => c.id === id)?.label ?? id;
  const memberName = (id: string) =>
    trip.members.find((m) => m.id === id)?.name ?? id;

  const memberRows = trip.members
    .map(
      (m) => `<tr>
        <td>${esc(m.name)}${m.status === "left" ? " (Left)" : ""}</td>
        <td>${esc(formatMinorMoney(ledger.paidByMemberBaseMinor[m.id] ?? 0, base))}</td>
        <td>${esc(formatMinorMoney(ledger.shareByMemberBaseMinor[m.id] ?? 0, base))}</td>
        <td>${esc(formatMinorMoney(ledger.netByMemberBaseMinor[m.id] ?? 0, base, { signed: true }))}</td>
      </tr>`
    )
    .join("");

  const transferRows =
    ledger.simplifiedTransfers.length === 0
      ? `<tr><td colspan="3">All group balances are settled.</td></tr>`
      : ledger.simplifiedTransfers
          .map(
            (t) => `<tr>
              <td>${esc(t.from.name)}</td>
              <td>${esc(t.to.name)}</td>
              <td>${esc(formatMinorMoney(t.amountMinor, base))}</td>
            </tr>`
          )
          .join("");

  const visibleExpenses = trip.expenses.filter(
    (e) => !e.isPrivate || e.createdById === ledger.selfId || e.paidById === ledger.selfId
  );

  const catTotals = new Map<string, number>();
  for (const raw of visibleExpenses) {
    const exp = normalizeExpenseRecord(raw, base);
    if (exp.isPersonal) continue;
    const key = catLabel(exp.category);
    const sign = exp.isRefund ? -1 : 1;
    catTotals.set(key, (catTotals.get(key) ?? 0) + sign * (exp.baseAmountMinor ?? 0));
  }
  const categoryRows =
    catTotals.size === 0
      ? `<tr><td colspan="2">No shared category expenses yet.</td></tr>`
      : Array.from(catTotals.entries())
          .sort((a, b) => b[1] - a[1])
          .map(
            ([label, amt]) => `<tr>
              <td>${esc(label)}</td>
              <td>${esc(formatMinorMoney(amt, base))}</td>
            </tr>`
          )
          .join("");

  const settlementRows =
    (trip.settlements ?? []).length === 0
      ? `<tr><td colspan="6">No settlements recorded.</td></tr>`
      : (trip.settlements ?? [])
          .map(
            (st) => `<tr>
              <td>${esc(new Date(st.settledAt).toLocaleDateString())}</td>
              <td>${esc(memberName(st.fromMemberId))}</td>
              <td>${esc(memberName(st.toMemberId))}</td>
              <td>${esc(st.method.toUpperCase())}</td>
              <td>${esc(st.status.replace(/_/g, " "))}</td>
              <td><strong>${esc(formatMinorMoney(st.baseAmountMinor, base))}</strong></td>
            </tr>`
          )
          .join("");

  const expenseRows = visibleExpenses
    .map((raw) => {
      const exp = normalizeExpenseRecord(raw, base);
      const paid = getExpensePaidMapMinor(exp, base);
      const shares = getExpenseShareMapMinor(exp, base);
      return `<tr>
        <td>Day ${esc(exp.dayNumber)}<br><small>${esc((exp.expenseAt ?? exp.dateLabel).slice(0, 10))}</small></td>
        <td><strong>${esc(exp.title)}</strong>${exp.isRefund ? " <small>(Refund)</small>" : ""}${exp.isPersonal ? " <small>(Personal)</small>" : ""}${exp.location ? `<br><small>${esc(exp.location)}</small>` : ""}</td>
        <td>${esc(catLabel(exp.category))}</td>
        <td>${esc(exp.splitMethod ?? "equal")}</td>
        <td>${esc(Object.entries(paid).map(([id, a]) => `${memberName(id)}: ${formatMinorMoney(a, base)}`).join(", "))}</td>
        <td>${esc(Object.entries(shares).map(([id, a]) => `${memberName(id)}: ${formatMinorMoney(a, base)}`).join(", "))}</td>
        <td><strong>${esc(formatMinorMoney(exp.baseAmountMinor ?? 0, base))}</strong></td>
      </tr>`;
    })
    .join("");

  return `<!doctype html>
  <html>
    <head>
      <meta charset="utf-8" />
      <title>${esc(trip.name)} · Expense Report</title>
      <style>
        body { font-family: -apple-system, BlinkMacSystemFont, "Inter", sans-serif; color: #171717; margin: 32px; background: #fff; }
        h1, h2 { color: #205C43; margin: 0 0 8px; }
        .meta { color: #626262; font-size: 13px; margin-bottom: 20px; }
        .kpis { display: grid; grid-template-columns: repeat(4, 1fr); gap: 12px; margin-bottom: 24px; }
        .kpi { border: 1px solid #D6D6D6; border-radius: 10px; padding: 12px; }
        .kpi label { font-size: 11px; text-transform: uppercase; color: #626262; display: block; }
        .kpi strong { font-size: 18px; color: #205C43; }
        table { width: 100%; border-collapse: collapse; margin: 12px 0 24px; font-size: 12.5px; }
        th, td { border-bottom: 1px solid #D6D6D6; padding: 8px 6px; text-align: left; vertical-align: top; }
        th { background: #EBEBEB; color: #205C43; font-weight: 600; }
        @media print { button { display: none; } body { margin: 12px; } }
      </style>
    </head>
    <body>
      <button onclick="window.print()" style="float:right;background:#205C43;color:#fff;border:0;border-radius:8px;padding:8px 14px;cursor:pointer;">Print / Save PDF</button>
      <h1>trekko · ${esc(trip.name)}</h1>
      <div class="meta">${esc(trip.destination)} · ${esc(formatTripDateSpan(trip.startDate, trip.endDate))} · Invite code ${esc(trip.joinCode)} · Generated ${esc(new Date().toLocaleDateString())}</div>
      <div class="kpis">
        <div class="kpi"><label>Shared Expenses</label><strong>${esc(formatMinorMoney(ledger.totalSharedSpentBaseMinor, base))}</strong></div>
        <div class="kpi"><label>Trip Budget</label><strong>${esc(formatMinorMoney(ledger.tripBudgetBaseMinor, base))}</strong></div>
        <div class="kpi"><label>Remaining Budget</label><strong>${esc(formatMinorMoney(ledger.remainingBudgetBaseMinor, base))}</strong></div>
        <div class="kpi"><label>Total Settled</label><strong>${esc(formatMinorMoney(ledger.totalSettledBaseMinor, base))}</strong></div>
      </div>
      <h2>Member Balances</h2>
      <table><thead><tr><th>Member</th><th>Paid</th><th>Share</th><th>Net Balance</th></tr></thead><tbody>${memberRows}</tbody></table>
      <h2>Suggested Settlements</h2>
      <table><thead><tr><th>From</th><th>To</th><th>Amount</th></tr></thead><tbody>${transferRows}</tbody></table>
      <h2>Category Breakdown</h2>
      <table><thead><tr><th>Category</th><th>Shared Total</th></tr></thead><tbody>${categoryRows}</tbody></table>
      <h2>Settlement History (${(trip.settlements ?? []).length})</h2>
      <table><thead><tr><th>Date</th><th>From</th><th>To</th><th>Method</th><th>Status</th><th>Amount</th></tr></thead><tbody>${settlementRows}</tbody></table>
      <h2>Expense History (${visibleExpenses.length})</h2>
      <table><thead><tr><th>When</th><th>Expense</th><th>Category</th><th>Split</th><th>Paid By</th><th>Shares</th><th>Total</th></tr></thead><tbody>${expenseRows}</tbody></table>
    </body>
  </html>`;
}

export function openPrintableExpenseSummary(trip: Trip): void {
  const win = window.open("", "_blank", "width=960,height=800");
  if (!win) {
    throw new Error("Pop-up blocked — allow pop-ups to open the printable PDF summary.");
  }

  const html = buildPrintableExpenseHtml(trip);
  win.document.open();
  win.document.write(html);
  win.document.close();
}
