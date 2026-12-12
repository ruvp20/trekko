import { resolvePlaceSync } from "@/lib/geocoder";
import type { CurrencyCode, CurrencyConfig, ExpenseCategoryMeta } from "@/types/trip";

export const CURRENCIES: Record<CurrencyCode, CurrencyConfig> = {
  INR: {
    code: "INR",
    symbol: "₹",
    label: "Indian Rupee (INR)",
    locale: "en-IN",
    rateFromINR: 1,
    maxFractionDigits: 0,
  },
  USD: {
    code: "USD",
    symbol: "$",
    label: "US Dollar (USD)",
    locale: "en-US",
    rateFromINR: 0.012,
    maxFractionDigits: 0,
  },
  EUR: {
    code: "EUR",
    symbol: "€",
    label: "Euro (EUR)",
    locale: "en-IE",
    rateFromINR: 0.011,
    maxFractionDigits: 0,
  },
};

export const EXPENSE_CATEGORIES: ExpenseCategoryMeta[] = [
  { id: "stay", label: "Stay", defaultSub: "Accommodation" },
  { id: "food", label: "Food", defaultSub: "Dining & Cafes" },
  { id: "transport", label: "Transit", defaultSub: "Flights & Cabs" },
  { id: "activities", label: "Explore", defaultSub: "Tickets & Passes" },
  { id: "gear", label: "Gear", defaultSub: "Essentials" },
];

export function resolveDestinationCoords(destination: string): { lat: number; lon: number } | undefined {
  const match = resolvePlaceSync(destination);
  return match ? { lat: match.lat, lon: match.lon } : undefined;
}
