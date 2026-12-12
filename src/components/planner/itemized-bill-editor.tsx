import * as React from "react";
import { Plus, Trash2 } from "lucide-react";
import { Avatar } from "@/components/avatar";
import { Button } from "@/components/button";
import { Input } from "@/components/input";
import { SegmentedControl } from "@/components/segmented-control";
import {
  calculateItemizedBill,
  formatMinorMoney,
  fromMinorUnits,
  getCurrencyMeta,
  toMinorUnits,
} from "@/lib/expense-engine";
import { cn } from "@/lib/utils";
import type {
  CurrencyCode,
  ExpenseItemLine,
  ItemExtraDistribution,
  ItemizedBillSpec,
  Traveler,
} from "@/types/trip";

export function createBlankItemizedSpec(defaultMemberIds: string[]): ItemizedBillSpec {
  return {
    items: [
      {
        id: `item-${Date.now()}`,
        name: "",
        quantity: 1,
        unitPriceMinor: 0,
        discountMinor: 0,
        assignedToIds: [...defaultMemberIds],
      },
    ],
    taxMinor: 0,
    tipMinor: 0,
    serviceMinor: 0,
    deliveryMinor: 0,
    billDiscountMinor: 0,
    extraDistribution: "proportional",
    manualExtraMinor: {},
  };
}

export function ItemizedBillEditor({
  spec,
  onChange,
  members,
  currency,
}: {
  spec: ItemizedBillSpec;
  onChange: (next: ItemizedBillSpec) => void;
  members: Traveler[];
  currency: CurrencyCode;
}) {
  const cfg = getCurrencyMeta(currency);
  const stepMajor = cfg.minorDigits === 0 ? "1" : "0.01";
  const calc = React.useMemo(
    () =>
      calculateItemizedBill(
        spec,
        members.map((m) => m.id)
      ),
    [members, spec]
  );

  const addItem = () => {
    const activeIds = members.filter((m) => m.status !== "left").map((m) => m.id);
    const nextItem: ExpenseItemLine = {
      id: `item-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
      name: "",
      quantity: 1,
      unitPriceMinor: 0,
      discountMinor: 0,
      assignedToIds: activeIds.length > 0 ? activeIds : members.map((m) => m.id),
    };
    onChange({ ...spec, items: [...spec.items, nextItem] });
  };

  const updateItem = (itemId: string, patch: Partial<ExpenseItemLine>) => {
    onChange({
      ...spec,
      items: spec.items.map((it) => (it.id === itemId ? { ...it, ...patch } : it)),
    });
  };

  const removeItem = (itemId: string) => {
    if (spec.items.length <= 1) return;
    onChange({
      ...spec,
      items: spec.items.filter((it) => it.id !== itemId),
    });
  };

  const toggleAssignee = (item: ExpenseItemLine, memberId: string) => {
    const has = item.assignedToIds.includes(memberId);
    const nextAssigned = has
      ? item.assignedToIds.filter((id) => id !== memberId)
      : [...item.assignedToIds, memberId];
    updateItem(item.id, { assignedToIds: nextAssigned });
  };

  const updateExtraField = (
    field: "taxMinor" | "tipMinor" | "serviceMinor" | "deliveryMinor" | "billDiscountMinor",
    raw: string
  ) => {
    const num = Number(raw);
    onChange({
      ...spec,
      [field]: Number.isFinite(num) && num >= 0 ? toMinorUnits(num, currency) : 0,
    });
  };

  return (
    <div className="flex flex-col gap-3 rounded-2xl border border-border bg-muted/25 p-3.5">
      <div className="flex items-center justify-between gap-2">
        <div>
          <div className="text-[12.5px] font-semibold text-foreground">
            Itemized receipt lines
          </div>
          <div className="text-[11px] text-muted-foreground">
            Assign each item to one or more travelers, then add tax, tip, or discounts.
          </div>
        </div>
        <Button type="button" size="xs" variant="secondary" icon={<Plus size={13} />} onClick={addItem}>
          Add item
        </Button>
      </div>

      <div className="flex flex-col gap-2.5">
        {spec.items.map((item, idx) => {
          const netMinor = Math.max(
            0,
            Math.round(item.quantity * item.unitPriceMinor) - (item.discountMinor || 0)
          );
          return (
            <div
              key={item.id}
              className="flex flex-col gap-2.5 rounded-xl border border-border bg-card p-3"
            >
              <div className="grid grid-cols-12 gap-2 items-end">
                <div className="col-span-12 sm:col-span-5">
                  <Input
                    size="sm"
                    label={idx === 0 ? "Item name" : undefined}
                    placeholder="e.g. Woodfired pizza"
                    value={item.name}
                    onValueChange={(v) => updateItem(item.id, { name: v })}
                  />
                </div>
                <div className="col-span-4 sm:col-span-2">
                  <label className="block">
                    {idx === 0 && (
                      <span className="mb-1 block text-[11px] font-medium text-muted-foreground">
                        Qty
                      </span>
                    )}
                    <input
                      type="number"
                      min="0.25"
                      step="0.25"
                      value={item.quantity}
                      onChange={(e) =>
                        updateItem(item.id, {
                          quantity: Math.max(0, Number(e.target.value) || 0),
                        })
                      }
                      className="h-8 w-full rounded-lg border border-border bg-background px-2 text-[12.5px] tabular-nums outline-none focus:border-primary"
                    />
                  </label>
                </div>
                <div className="col-span-5 sm:col-span-3">
                  <label className="block">
                    {idx === 0 && (
                      <span className="mb-1 block text-[11px] font-medium text-muted-foreground">
                        Unit price ({cfg.symbol})
                      </span>
                    )}
                    <input
                      type="number"
                      min="0"
                      step={stepMajor}
                      value={
                        item.unitPriceMinor > 0
                          ? fromMinorUnits(item.unitPriceMinor, currency)
                          : ""
                      }
                      placeholder="0"
                      onChange={(e) => {
                        const val = Number(e.target.value);
                        updateItem(item.id, {
                          unitPriceMinor:
                            Number.isFinite(val) && val >= 0
                              ? toMinorUnits(val, currency)
                              : 0,
                        });
                      }}
                      className="h-8 w-full rounded-lg border border-border bg-background px-2 text-[12.5px] tabular-nums outline-none focus:border-primary"
                    />
                  </label>
                </div>
                <div className="col-span-3 sm:col-span-2 flex items-center justify-end gap-1">
                  <span className="text-[11.5px] font-semibold text-foreground tabular-nums">
                    {formatMinorMoney(netMinor, currency)}
                  </span>
                  {spec.items.length > 1 && (
                    <button
                      type="button"
                      aria-label="Remove item"
                      onClick={() => removeItem(item.id)}
                      className="grid size-7 shrink-0 place-items-center rounded-lg text-muted-foreground hover:bg-destructive/10 hover:text-destructive cursor-pointer"
                    >
                      <Trash2 size={13} />
                    </button>
                  )}
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-[11px] font-medium text-muted-foreground mr-0.5">
                    Split:
                  </span>
                  {members.map((m) => {
                    const selected = item.assignedToIds.includes(m.id);
                    return (
                      <button
                        key={m.id}
                        type="button"
                        onClick={() => toggleAssignee(item, m.id)}
                        className={cn(
                          "inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium transition-colors cursor-pointer",
                          selected
                            ? "border-primary bg-primary text-primary-foreground"
                            : "border-border bg-background text-muted-foreground hover:border-primary/40"
                        )}
                      >
                        <Avatar name={m.name} size="xs" />
                        <span>{m.isSelf ? "You" : m.name.split(" ")[0]}</span>
                      </button>
                    );
                  })}
                  <button
                    type="button"
                    onClick={() =>
                      updateItem(item.id, {
                        assignedToIds: members.filter((m) => m.status !== "left").map((m) => m.id),
                      })
                    }
                    className="rounded-full px-2 py-0.5 text-[10.5px] font-medium text-primary hover:bg-secondary cursor-pointer"
                  >
                    All
                  </button>
                </div>

                <label className="inline-flex items-center gap-1 text-[11px] text-muted-foreground">
                  <span>Disc:</span>
                  <input
                    type="number"
                    min="0"
                    step={stepMajor}
                    value={
                      item.discountMinor > 0
                        ? fromMinorUnits(item.discountMinor, currency)
                        : ""
                    }
                    placeholder="0"
                    onChange={(e) => {
                      const val = Number(e.target.value);
                      updateItem(item.id, {
                        discountMinor:
                          Number.isFinite(val) && val >= 0 ? toMinorUnits(val, currency) : 0,
                      });
                    }}
                    className="h-6 w-16 rounded border border-border bg-background px-1.5 text-[11px] text-foreground tabular-nums outline-none focus:border-primary"
                  />
                </label>
              </div>
            </div>
          );
        })}
      </div>

      {/* Bill-level taxes, tips, fees & discounts */}
      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-5">
        {(
          [
            ["Tax", "taxMinor", spec.taxMinor],
            ["Tip", "tipMinor", spec.tipMinor],
            ["Service", "serviceMinor", spec.serviceMinor],
            ["Delivery", "deliveryMinor", spec.deliveryMinor],
            ["Discount (-)", "billDiscountMinor", spec.billDiscountMinor],
          ] as const
        ).map(([label, key, valMinor]) => (
          <label key={key} className="block rounded-xl border border-border bg-card px-2.5 py-2">
            <span className="block text-[10.5px] font-medium text-muted-foreground">
              {label} ({cfg.symbol})
            </span>
            <input
              type="number"
              min="0"
              step={stepMajor}
              value={valMinor > 0 ? fromMinorUnits(valMinor, currency) : ""}
              placeholder="0"
              onChange={(e) => updateExtraField(key, e.target.value)}
              className="mt-0.5 w-full bg-transparent text-[12.5px] font-semibold text-foreground tabular-nums outline-none"
            />
          </label>
        ))}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
        <span className="text-[11.5px] font-medium text-foreground">
          Distribute tax, tip & discount:
        </span>
        <SegmentedControl
          label="Extra charge distribution"
          size="sm"
          value={spec.extraDistribution}
          onValueChange={(v) =>
            onChange({ ...spec, extraDistribution: v as ItemExtraDistribution })
          }
          options={[
            { value: "proportional", label: "Proportional" },
            { value: "equal", label: "Equal" },
            { value: "manual", label: "Manual" },
          ]}
        />
      </div>

      {spec.extraDistribution === "manual" && calc.participantIds.length > 0 && (
        <div className="grid grid-cols-2 gap-2 rounded-xl border border-border bg-card p-2.5 sm:grid-cols-3">
          {calc.participantIds.map((id) => {
            const member = members.find((m) => m.id === id);
            const valMinor = spec.manualExtraMinor?.[id] ?? 0;
            return (
              <label key={id} className="flex flex-col gap-0.5 text-[11px]">
                <span className="truncate font-medium text-foreground">
                  {member?.isSelf ? "You" : member?.name ?? id}
                </span>
                <input
                  type="number"
                  step={stepMajor}
                  value={valMinor !== 0 ? fromMinorUnits(valMinor, currency) : ""}
                  placeholder="0"
                  onChange={(e) => {
                    const num = Number(e.target.value);
                    onChange({
                      ...spec,
                      manualExtraMinor: {
                        ...(spec.manualExtraMinor ?? {}),
                        [id]: Number.isFinite(num) ? toMinorUnits(num, currency) : 0,
                      },
                    });
                  }}
                  className="h-7 rounded border border-border bg-background px-2 text-[12px] tabular-nums outline-none focus:border-primary"
                />
              </label>
            );
          })}
        </div>
      )}

      {/* Per-participant itemized breakdown */}
      {calc.participantIds.length > 0 && (
        <div className="rounded-xl border border-border bg-card p-2.5 text-[11.5px]">
          <div className="mb-1.5 flex items-center justify-between font-semibold text-foreground">
            <span>Itemized per-member breakdown</span>
            <span className="tabular-nums text-primary">
              Total {formatMinorMoney(calc.grandTotalMinor, currency)}
            </span>
          </div>
          <div className="flex flex-col gap-1">
            {calc.participantIds.map((id) => {
              const member = members.find((m) => m.id === id);
              const sub = calc.participantSubtotalsMinor[id] ?? 0;
              const ext = calc.participantExtrasMinor[id] ?? 0;
              const tot = calc.participantTotalsMinor[id] ?? sub + ext;
              return (
                <div key={id} className="flex items-center justify-between text-muted-foreground tabular-nums">
                  <span className="text-foreground font-medium">
                    {member?.isSelf ? `${member.name} (You)` : member?.name ?? id}
                  </span>
                  <span>
                    Items {formatMinorMoney(sub, currency)}{" "}
                    {ext >= 0 ? "+" : "−"} {formatMinorMoney(Math.abs(ext), currency)} ={" "}
                    <strong className="text-foreground">{formatMinorMoney(tot, currency)}</strong>
                  </span>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
