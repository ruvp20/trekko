export type CurrencyCode =
  | "INR"
  | "USD"
  | "EUR"
  | "GBP"
  | "JPY"
  | "AED"
  | "THB"
  | "SGD"
  | "CHF";

export type NavTab = "home" | "people" | "activity" | "trips" | "plan" | "expenses" | "you";

export type TripStatus = "upcoming" | "planning" | "completed";

export type PredefinedExpenseCategoryId =
  | "accommodation"
  | "flights"
  | "train"
  | "bus"
  | "taxi"
  | "fuel"
  | "food"
  | "groceries"
  | "shopping"
  | "activities"
  | "sightseeing"
  | "entertainment"
  | "tickets"
  | "parking"
  | "tolls"
  | "medical"
  | "miscellaneous";

/** Supports all 17 built-in categories plus legacy IDs and user-defined custom categories. */
export type ExpenseCategoryId =
  | PredefinedExpenseCategoryId
  | "stay"
  | "transport"
  | "gear"
  | (string & {});

export type SplitType = "equal" | "selected" | "custom";

export type SplitMethod =
  | "equal"
  | "percent"
  | "exact"
  | "shares"
  | "adjustment"
  | "reimbursement"
  | "itemized"
  | "personal";

export type CategoryIconKey =
  | "hotel"
  | "plane"
  | "train"
  | "bus"
  | "car"
  | "fuel"
  | "utensils"
  | "groceries"
  | "bag"
  | "compass"
  | "camera"
  | "music"
  | "ticket"
  | "parking"
  | "tolls"
  | "medical"
  | "sparkles"
  | "receipt";

export type TripRole = "owner" | "member";

export interface Traveler {
  id: string;
  name: string;
  initials: string;
  username?: string;
  role?: TripRole;
  isSelf?: boolean;
  avatar?: string;
  status?: "active" | "left";
  joinedAt?: string;
  leftAt?: string;
}

export interface ExpenseCategoryMeta {
  id: string;
  label: string;
  defaultSub: string;
  iconKey: CategoryIconKey;
  isCustom?: boolean;
  createdBy?: string;
}

export interface ExpensePayer {
  memberId: string;
  /** Paid amount in expense's converted baseCurrency minor units (e.g. paise/cents). */
  paidMinor: number;
  /** Original currency minor units paid before FX conversion (preserves multi-currency multi-payer totals). */
  paidOriginalMinor?: number;
}

export interface ExpenseParticipantShare {
  memberId: string;
  /** Allocated share in expense baseCurrency minor units. */
  shareMinor: number;
  /** Percentage in basis points (e.g. 4000 = 40.00%). */
  percentBps?: number;
  /** Explicit exact amount in original currency minor units. */
  exactMinor?: number;
  /** Weighted shares in milli-shares (1000 = 1 share). */
  weightShares?: number;
  /** Signed adjustment in original currency minor units (+/-). */
  adjustmentMinor?: number;
  included: boolean;
}

export interface ExpenseItemLine {
  id: string;
  name: string;
  quantity: number;
  /** Unit price in original currency minor units. */
  unitPriceMinor: number;
  /** Item-level discount in original currency minor units. */
  discountMinor: number;
  assignedToIds: string[];
  /** Optional custom member weights within this single item. */
  weightByMemberId?: Record<string, number>;
}

export type ItemExtraDistribution = "proportional" | "equal" | "manual";

export interface ItemizedBillSpec {
  items: ExpenseItemLine[];
  taxMinor: number;
  tipMinor: number;
  serviceMinor: number;
  deliveryMinor: number;
  billDiscountMinor: number;
  extraDistribution: ItemExtraDistribution;
  manualExtraMinor?: Record<string, number>;
}

export interface ExpenseReceiptAttachment {
  name: string;
  mimeType: string;
  dataUrl: string;
  hasDataUrl?: boolean;
  source?: "camera" | "gallery" | "file";
  extractedMerchant?: string;
  extractedDate?: string;
  extractedTotalMinor?: number;
  verified: boolean;
}

export interface ExpenseComment {
  id: string;
  authorId: string;
  authorName: string;
  text: string;
  createdAt: string;
  editedAt?: string;
  deletedAt?: string;
}

export interface ExpenseDispute {
  id: string;
  raisedById: string;
  raisedByName: string;
  reason: string;
  status: "open" | "resolved";
  createdAt: string;
  resolvedById?: string;
  resolvedByName?: string;
  resolvedAt?: string;
  resolutionNote?: string;
}

export interface ExpenseVersionEntry {
  version: number;
  editedById: string;
  editedByName: string;
  editedAt: string;
  summary: string;
  previousAmountMinor?: number;
  previousSplitMethod?: SplitMethod;
}

export type ReimbursementStatus =
  | "requested"
  | "partially_reimbursed"
  | "completed";

export interface TripExpense {
  id: string;
  title: string;
  /** Legacy/compact INR total in major INR units for backward-compatible dashboards. */
  amountINR: number;
  category: ExpenseCategoryId;
  subCategory: string;
  paidById: string;
  splitType: SplitType;
  splitWithIds: string[];
  customShares?: Record<string, number>;
  dayNumber: number;
  dateLabel: string;

  /** Full precision multi-currency & Splitwise-style split model */
  notes?: string;
  location?: string;
  linkedStopId?: string;
  expenseAt?: string;
  originalAmountMinor?: number;
  originalCurrency?: CurrencyCode;
  exchangeRate?: number;
  rateSource?: "static_estimate" | "manual" | "cached";
  rateTimestamp?: string;
  baseCurrency?: CurrencyCode;
  baseAmountMinor?: number;
  payers?: ExpensePayer[];
  splitMethod?: SplitMethod;
  shares?: ExpenseParticipantShare[];
  itemizedBill?: ItemizedBillSpec;
  isPersonal?: boolean;
  isPrivate?: boolean;
  isReimbursement?: boolean;
  reimbursementStatus?: ReimbursementStatus;
  reimbursedMinor?: number;
  reimbursementNotes?: string;
  isRefund?: boolean;
  refundOfExpenseId?: string;
  receipt?: ExpenseReceiptAttachment;
  comments?: ExpenseComment[];
  disputes?: ExpenseDispute[];
  versionHistory?: ExpenseVersionEntry[];
  createdById?: string;
  createdAt?: string;
  updatedAt?: string;
  version?: number;
  idempotencyKey?: string;
}

export type SettlementPaymentMethod =
  | "upi"
  | "cash"
  | "bank"
  | "card"
  | "other";

export type SettlementStatus =
  | "pending_confirmation"
  | "confirmed"
  | "rejected"
  | "cancelled"
  | "reversed";

export interface SettlementRecord {
  id: string;
  fromMemberId: string;
  toMemberId: string;
  amountMinor: number;
  currency: CurrencyCode;
  exchangeRate: number;
  baseAmountMinor: number;
  method: SettlementPaymentMethod;
  settledAt: string;
  referenceId?: string;
  proofDataUrl?: string;
  hasProofDataUrl?: boolean;
  upiId?: string;
  notes?: string;
  status: SettlementStatus;
  confirmedById?: string;
  confirmedAt?: string;
  rejectedById?: string;
  rejectedAt?: string;
  rejectionReason?: string;
  cancelledAt?: string;
  reversedById?: string;
  reversedAt?: string;
  reversalReason?: string;
  isAdvancePayment?: boolean;
  reimbursementExpenseId?: string;
  idempotencyKey: string;
  createdById: string;
}

export type ExpenseActivityAction =
  | "expense_added"
  | "expense_edited"
  | "expense_deleted"
  | "expense_duplicated"
  | "expense_refunded"
  | "expense_commented"
  | "expense_dispute_opened"
  | "expense_dispute_resolved"
  | "split_method_changed"
  | "member_added_to_expense"
  | "reimbursement_requested"
  | "reimbursement_updated"
  | "settlement_recorded"
  | "settlement_confirmed"
  | "settlement_rejected"
  | "settlement_cancelled"
  | "settlement_reversed"
  | "category_created"
  | "member_joined"
  | "member_left"
  | "trip_archived";

export interface ExpenseActivityEntry {
  id: string;
  action: ExpenseActivityAction;
  actorId: string;
  actorName: string;
  summary: string;
  expenseId?: string;
  settlementId?: string;
  amountDeltaMinor?: number;
  currency?: CurrencyCode;
  createdAt: string;
}

export interface TripNotification {
  id: string;
  kind:
    | "expense_added"
    | "share_changed"
    | "reimbursement_requested"
    | "settlement_recorded"
    | "settlement_confirmation_needed"
    | "settlement_updated"
    | "budget_warning"
    | "payment_reminder"
    | "dispute_opened";
  title: string;
  body: string;
  recipientIds: string[];
  relatedId?: string;
  reminderKey?: string;
  read: boolean;
  readByIds?: string[];
  createdAt: string;
}

export interface SavedSplitPreset {
  id: string;
  name: string;
  splitMethod: SplitMethod;
  participantIds: string[];
  percentByMember?: Record<string, number>;
  sharesByMember?: Record<string, number>;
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
  baseCurrency?: CurrencyCode;
  notes: string;
  joinCode: string;
  ownerUsername?: string;
  ownerMemberId?: string;
  members: Traveler[];
  days: ItineraryDay[];
  expenses: TripExpense[];
  packingTasks: PackingTask[];
  settledTransfers: Record<string, boolean>;
  customCategories?: ExpenseCategoryMeta[];
  categoryBudgetsINR?: Record<string, number>;
  savedSplitPresets?: SavedSplitPreset[];
  simplifyDebts?: boolean;
  settlements?: SettlementRecord[];
  activityLogs?: ExpenseActivityEntry[];
  notifications?: TripNotification[];
  archived?: boolean;
  reminderLastSent?: Record<string, string>;
}

export interface CurrencyConfig {
  code: CurrencyCode;
  symbol: string;
  label: string;
  locale: string;
  /** Value of 1 INR in this currency (e.g. USD ≈ 0.0118). */
  rateFromINR: number;
  minorDigits: number;
  maxFractionDigits: number;
}
