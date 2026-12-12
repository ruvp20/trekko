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

const CITY_COORDS: Record<string, { lat: number; lon: number }> = {
  goa: { lat: 15.2993, lon: 74.124 },
  mumbai: { lat: 19.076, lon: 72.8777 },
  delhi: { lat: 28.6139, lon: 77.209 },
  bengaluru: { lat: 12.9716, lon: 77.5946 },
  bangalore: { lat: 12.9716, lon: 77.5946 },
  jaipur: { lat: 26.9124, lon: 75.7873 },
  udaipur: { lat: 24.5854, lon: 73.7125 },
  manali: { lat: 32.2432, lon: 77.1892 },
  ladakh: { lat: 34.1526, lon: 77.5771 },
  leh: { lat: 34.1526, lon: 77.5771 },
  kerala: { lat: 9.9312, lon: 76.2673 },
  kochi: { lat: 9.9312, lon: 76.2673 },
  rishikesh: { lat: 30.0869, lon: 78.2676 },
  kyoto: { lat: 35.0116, lon: 135.7681 },
  tokyo: { lat: 35.6762, lon: 139.6503 },
  bali: { lat: -8.3405, lon: 115.092 },
  bangkok: { lat: 13.7563, lon: 100.5018 },
  singapore: { lat: 1.3521, lon: 103.8198 },
  dubai: { lat: 25.2048, lon: 55.2708 },
  london: { lat: 51.5072, lon: -0.1276 },
  paris: { lat: 48.8566, lon: 2.3522 },
  lisbon: { lat: 38.7223, lon: -9.1393 },
  newyork: { lat: 40.7128, lon: -74.006 },
  "new york": { lat: 40.7128, lon: -74.006 },
  sanfrancisco: { lat: 37.7749, lon: -122.4194 },
  zurich: { lat: 47.3769, lon: 8.5417 },
  seoul: { lat: 37.5665, lon: 126.978 },
};

export function resolveDestinationCoords(destination: string): { lat: number; lon: number } {
  const lower = destination.toLowerCase();
  for (const [city, coords] of Object.entries(CITY_COORDS)) {
    if (lower.includes(city)) return coords;
  }
  // Deterministic fallback inside habitable latitudes so unknown destinations still plot cleanly
  let hash = 0;
  for (let i = 0; i < lower.length; i += 1) {
    hash = (hash * 31 + lower.charCodeAt(i)) % 10000;
  }
  return {
    lat: 12 + (hash % 36),
    lon: -80 + ((hash * 7) % 210),
  };
}
