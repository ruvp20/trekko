import { resolvePlaceSync } from "@/lib/geocoder";
import type {
  CurrencyCode,
  CurrencyConfig,
  ExpenseCategoryMeta,
} from "@/types/trip";

export const CURRENCIES: Record<CurrencyCode, CurrencyConfig> = {
  INR: {
    code: "INR",
    symbol: "₹",
    label: "Indian Rupee (INR)",
    locale: "en-IN",
    rateFromINR: 1,
    minorDigits: 2,
    maxFractionDigits: 2,
  },
  USD: {
    code: "USD",
    symbol: "$",
    label: "US Dollar (USD)",
    locale: "en-US",
    rateFromINR: 1 / 84.5,
    minorDigits: 2,
    maxFractionDigits: 2,
  },
  EUR: {
    code: "EUR",
    symbol: "€",
    label: "Euro (EUR)",
    locale: "en-IE",
    rateFromINR: 1 / 91.2,
    minorDigits: 2,
    maxFractionDigits: 2,
  },
  GBP: {
    code: "GBP",
    symbol: "£",
    label: "British Pound (GBP)",
    locale: "en-GB",
    rateFromINR: 1 / 107.0,
    minorDigits: 2,
    maxFractionDigits: 2,
  },
  JPY: {
    code: "JPY",
    symbol: "¥",
    label: "Japanese Yen (JPY)",
    locale: "ja-JP",
    rateFromINR: 1 / 0.56,
    minorDigits: 0,
    maxFractionDigits: 0,
  },
  AED: {
    code: "AED",
    symbol: "AED",
    label: "UAE Dirham (AED)",
    locale: "en-AE",
    rateFromINR: 1 / 23.0,
    minorDigits: 2,
    maxFractionDigits: 2,
  },
  THB: {
    code: "THB",
    symbol: "฿",
    label: "Thai Baht (THB)",
    locale: "th-TH",
    rateFromINR: 1 / 2.45,
    minorDigits: 2,
    maxFractionDigits: 2,
  },
  SGD: {
    code: "SGD",
    symbol: "S$",
    label: "Singapore Dollar (SGD)",
    locale: "en-SG",
    rateFromINR: 1 / 63.0,
    minorDigits: 2,
    maxFractionDigits: 2,
  },
  CHF: {
    code: "CHF",
    symbol: "CHF",
    label: "Swiss Franc (CHF)",
    locale: "de-CH",
    rateFromINR: 1 / 96.0,
    minorDigits: 2,
    maxFractionDigits: 2,
  },
};

export const EXPENSE_CATEGORIES: ExpenseCategoryMeta[] = [
  { id: "accommodation", label: "Accommodation", defaultSub: "Hotels & Stays", iconKey: "hotel" },
  { id: "flights", label: "Flights", defaultSub: "Airfare & Baggage", iconKey: "plane" },
  { id: "train", label: "Train", defaultSub: "Rail & Metro", iconKey: "train" },
  { id: "bus", label: "Bus", defaultSub: "Coaches & Shuttles", iconKey: "bus" },
  { id: "taxi", label: "Taxi and Cab", defaultSub: "Cabs & Rideshare", iconKey: "car" },
  { id: "fuel", label: "Fuel", defaultSub: "Petrol & Charging", iconKey: "fuel" },
  { id: "food", label: "Food and Drinks", defaultSub: "Meals, Cafes & Drinks", iconKey: "utensils" },
  { id: "groceries", label: "Groceries", defaultSub: "Supermarket & Snacks", iconKey: "groceries" },
  { id: "shopping", label: "Shopping", defaultSub: "Souvenirs & Gear", iconKey: "bag" },
  { id: "activities", label: "Activities", defaultSub: "Tours & Experiences", iconKey: "compass" },
  { id: "sightseeing", label: "Sightseeing", defaultSub: "Landmarks & Views", iconKey: "camera" },
  { id: "entertainment", label: "Entertainment", defaultSub: "Shows & Nightlife", iconKey: "music" },
  { id: "tickets", label: "Tickets", defaultSub: "Passes & Entry Fees", iconKey: "ticket" },
  { id: "parking", label: "Parking", defaultSub: "Lots & Garages", iconKey: "parking" },
  { id: "tolls", label: "Tolls", defaultSub: "Highways & Bridges", iconKey: "tolls" },
  { id: "medical", label: "Medical", defaultSub: "Pharmacy & First Aid", iconKey: "medical" },
  { id: "miscellaneous", label: "Miscellaneous", defaultSub: "Other Expenses", iconKey: "sparkles" },
];

export const LEGACY_CATEGORY_MAP: Record<string, string> = {
  stay: "accommodation",
  transport: "taxi",
  gear: "shopping",
};

export function resolveDestinationCoords(
  destination: string
): { lat: number; lon: number } | undefined {
  const match = resolvePlaceSync(destination);
  return match ? { lat: match.lat, lon: match.lon } : undefined;
}
