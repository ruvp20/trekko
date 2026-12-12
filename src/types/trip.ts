export type CurrencyCode = "INR" | "USD" | "EUR";

export type NavTab = "home" | "trips" | "plan" | "expenses" | "you";

export type TripStatus = "upcoming" | "planning" | "completed";

export type ExpenseCategoryId = "stay" | "food" | "transport" | "activities" | "gear";

export type SplitType = "equal" | "selected" | "custom";

export interface Traveler {
  id: string;
  name: string;
  initials: string;
  isSelf?: boolean;
  avatar?: string;
}

export interface ExpenseCategoryMeta {
  id: ExpenseCategoryId;
  label: string;
  defaultSub: string;
}

export interface TripExpense {
  id: string;
  title: string;
  amountINR: number;
  category: ExpenseCategoryId;
  subCategory: string;
  paidById: string;
  splitType: SplitType;
  splitWithIds: string[];
  customShares?: Record<string, number>;
  dayNumber: number;
  dateLabel: string;
}

export type StopKind = "transit" | "stay" | "food" | "explore";

export interface ItineraryStop {
  id: string;
  time: string;
  title: string;
  location: string;
  kind: StopKind;
  energy: number;
  durationHrs: number;
  estimatedINR: number;
  done: boolean;
  note?: string;
}

export interface ItineraryDay {
  dayNumber: number;
  dateISO: string;
  dayBadge: string;
  title: string;
  subtitle: string;
  plannedBudgetINR: number;
  stops: ItineraryStop[];
}

export interface PackingTask {
  id: string;
  listId: "bookings" | "bag" | "group";
  label: string;
  done: boolean;
  due?: string;
  late?: boolean;
  assigneeId?: string;
}

export interface Trip {
  id: string;
  name: string;
  destination: string;
  country: string;
  originCity: string;
  originCoords?: { lat: number; lon: number };
  destCoords?: { lat: number; lon: number };
  startDate: string;
  endDate: string;
  status: TripStatus;
  heroImage?: string;
  budgetINR: number;
  notes: string;
  joinCode: string;
  members: Traveler[];
  days: ItineraryDay[];
  expenses: TripExpense[];
  packingTasks: PackingTask[];
  settledTransfers: Record<string, boolean>;
}

export interface CurrencyConfig {
  code: CurrencyCode;
  symbol: string;
  label: string;
  locale: string;
  rateFromINR: number;
  maxFractionDigits: number;
}
