import * as React from "react";
import {
  cloudCheckHealth,
  cloudCheckSession,
  cloudFetchExpenseReceipt,
  cloudFetchMyTrips,
  cloudFetchSettlementProof,
  cloudJoinByCode,
  cloudReadSession,
  cloudPasswordAuth,
  type AuthUser,
  cloudLogout,
  getStableLocalDeviceId,
} from "@/lib/cloud-api";
import {
  claimGoogleSignIn,
  clearPendingGoogleSignIn,
  GOOGLE_SIGN_IN_STARTED,
  googleSignInFailure,
  readPendingGoogleSignIn,
} from "@/lib/google-sign-in";
import {
  clearSyncQueue,
  discardFailedSyncOp,
  enqueueSyncOperation,
  flushSyncQueue,
  loadSyncQueue,
  readFailedSyncOpsSync,
  readSyncQueueSync,
  retryFailedSyncOp,
  type ExpenseOutboxPayload,
  type NotificationOutboxPayload,
  type OutboxOperation,
  type SettlementOutboxPayload,
} from "@/lib/sync-queue";
import { resolvePlaceAsync, resolvePlaceSync } from "@/lib/geocoder";
import {
  SYNC_CHANNEL_NAME,
  decodeInviteFromUrl,
  generateJoinCode,
  normalizeJoinCode,
} from "@/lib/join-code";
import {
  computeFinancialLedger,
  convertMinorUnits,
  formatMinorMoney,
  fromMinorUnits,
  getDefaultExchangeRate,
  isTripOwner,
  legacySplitTypeFromMethod,
  normalizeCategoryId,
  resolveTripRole,
  toMinorUnits,
} from "@/lib/expense-engine";
import { formatLocalDateISO, getTodayISO, initialsOf } from "@/lib/trip-math";
import { toast } from "@/components/toast-stack";
import type {
  CategoryIconKey,
  CurrencyCode,
  ExpenseActivityEntry,
  ExpenseCategoryMeta,
  ExpenseDispute,
  ExpenseParticipantShare,
  ExpensePayer,
  ExpenseReceiptAttachment,
  ItemizedBillSpec,
  ItineraryStop,
  NavTab,
  PackingTask,
  SavedSplitPreset,
  SettlementPaymentMethod,
  SettlementRecord,
  SplitMethod,
  Traveler,
  Trip,
  TripExpense,
  TripNotification,
  TripRole,
} from "@/types/trip";

const LEGACY_STORAGE_KEY = "trekko-state-v1";
const WORKSPACE_KEY_PREFIX = "trekko-state-v1:";
const AUTH_STORAGE_KEY = "trekko-auth-v1";
const SIGNED_OUT_KEY = "trekko-signed-out-v1";

export interface AuthSession {
  username: string;
  displayName: string;
  mode: "account" | "local";
  token?: string;
}

function detectStandalonePWA(): boolean {
  if (typeof window === "undefined") return false;
  return (
    window.matchMedia("(display-mode: standalone)").matches ||
    window.matchMedia("(display-mode: fullscreen)").matches ||
    Boolean((navigator as { standalone?: boolean }).standalone)
  );
}

function loadAuthSession(): AuthSession | null {
  try {
    const raw = window.localStorage.getItem(AUTH_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as AuthSession;
    return parsed?.username ? parsed : null;
  } catch {
    return null;
  }
}

function workspaceStorageKey(
  session: AuthSession | null,
  standalonePWA: boolean
): string | null {
  if (session?.username) {
    return `${WORKSPACE_KEY_PREFIX}${session.username.trim().toLowerCase()}`;
  }
  if (standalonePWA) {
    return `${WORKSPACE_KEY_PREFIX}local`;
  }
  return null;
}

function requesterIdForSession(
  session: AuthSession | null,
  standalonePWA: boolean
): string | null {
  if (session?.username) {
    const u = session.username.trim().toLowerCase();
    return u === "local" ? getStableLocalDeviceId() : u;
  }
  if (standalonePWA) {
    return getStableLocalDeviceId();
  }
  return null;
}

function localizeTripForUser(
  trip: Trip,
  requesterId: string | null,
  fallbackName: string
): Trip {
  const q = requesterId?.trim().toLowerCase() ?? "";
  const f = fallbackName.trim().toLowerCase();
  const selfMemberId =
    (q ? trip.members.find((m) => m.username?.toLowerCase() === q)?.id : undefined) ??
    (q && trip.ownerUsername?.toLowerCase() === q
      ? trip.ownerMemberId ?? trip.members.find((m) => m.role === "owner")?.id
      : undefined) ??
    (f ? trip.members.find((m) => !m.username && m.name.toLowerCase() === f)?.id : undefined) ??
    trip.members.find((m) => m.isSelf)?.id;

  return {
    ...trip,
    members: trip.members.map((m) => ({
      ...m,
      isSelf: selfMemberId ? m.id === selfMemberId : m.isSelf,
      role:
        m.role ??
        (trip.ownerMemberId && m.id === trip.ownerMemberId
          ? "owner"
          : trip.ownerUsername && m.username?.toLowerCase() === trip.ownerUsername.toLowerCase()
            ? "owner"
            : undefined),
    })),
  };
}

interface PersistedState {
  workspaceKey?: string | null;
  trips: Trip[];
  activeTripId: string | null;
  currency: CurrencyCode;
  userName: string;
}

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
}

function loadWorkspaceState(
  session: AuthSession | null,
  standalonePWA: boolean,
  overrideDisplayName?: string
): PersistedState {
  const fallbackName = overrideDisplayName?.trim() || session?.displayName || "You";
  const key = workspaceStorageKey(session, standalonePWA);
  const reqId = requesterIdForSession(session, standalonePWA);

  if (!key) {
    return {
      workspaceKey: null,
      trips: [],
      activeTripId: null,
      currency: "INR",
      userName: fallbackName,
    };
  }

  try {
    const raw = window.localStorage.getItem(key);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<PersistedState>;
      const trips = (Array.isArray(parsed.trips) ? parsed.trips : []).map((t) =>
        localizeTripForUser(t, reqId, parsed.userName?.trim() || fallbackName)
      );
      return {
        workspaceKey: key,
        trips,
        activeTripId:
          parsed.activeTripId && trips.some((t) => t.id === parsed.activeTripId)
            ? parsed.activeTripId
            : trips[0]?.id ?? null,
        currency: parsed.currency ?? "INR",
        userName: overrideDisplayName?.trim() || parsed.userName?.trim() || fallbackName,
      };
    }

    // One-time migration from unscoped localStorage cache only for matching user
    const legacyRaw = window.localStorage.getItem(LEGACY_STORAGE_KEY);
    if (legacyRaw) {
      const parsed = JSON.parse(legacyRaw) as Partial<PersistedState>;
      const candidateTrips = Array.isArray(parsed.trips) ? parsed.trips : [];
      const ownedOrMember = candidateTrips.filter((t) =>
        reqId ? resolveTripRole(t, reqId) !== null || (!t.ownerUsername && !t.members.some((m) => m.username)) : false
      );
      const localized = ownedOrMember.map((t) =>
        localizeTripForUser(t, reqId, parsed.userName?.trim() || fallbackName)
      );
      return {
        workspaceKey: key,
        trips: localized,
        activeTripId:
          parsed.activeTripId && localized.some((t) => t.id === parsed.activeTripId)
            ? parsed.activeTripId
            : localized[0]?.id ?? null,
        currency: parsed.currency ?? "INR",
        userName: overrideDisplayName?.trim() || parsed.userName?.trim() || fallbackName,
      };
    }
  } catch {
    // Fallback to clean empty state
  }
  return {
    workspaceKey: key,
    trips: [],
    activeTripId: null,
    currency: "INR",
    userName: fallbackName,
  };
}

export interface AddExpenseInput {
  title: string;
  amountINR: number;
  category: TripExpense["category"];
  subCategory: string;
  paidById: string;
  splitType: TripExpense["splitType"];
  splitWithIds: string[];
  customShares?: Record<string, number>;
  dayNumber: number;
}

export interface SaveExpenseInput {
  id?: string;
  title: string;
  notes?: string;
  location?: string;
  linkedStopId?: string;
  expenseAt: string;
  dayNumber: number;
  category: string;
  subCategory: string;
  originalCurrency: CurrencyCode;
  originalAmountMinor: number;
  exchangeRate: number;
  rateSource?: "static_estimate" | "manual" | "cached";
  rateTimestamp?: string;
  baseCurrency: CurrencyCode;
  baseAmountMinor: number;
  payers: ExpensePayer[];
  splitMethod: SplitMethod;
  shares: ExpenseParticipantShare[];
  splitWithIds: string[];
  itemizedBill?: ItemizedBillSpec;
  isPersonal: boolean;
  isPrivate: boolean;
  isReimbursement: boolean;
  reimbursementNotes?: string;
  isRefund?: boolean;
  refundOfExpenseId?: string;
  receipt?: ExpenseReceiptAttachment;
  idempotencyKey?: string;
}

export interface ExpenseDraftPreset {
  splitMethod?: SplitMethod;
  dayNumber?: number;
  linkedStopId?: string;
  title?: string;
  originalAmountMajor?: number;
}

export interface SettlePreset {
  fromMemberId?: string;
  toMemberId?: string;
  amountMinor?: number;
  reimbursementExpenseId?: string;
}

export interface RecordSettlementInput {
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
  upiId?: string;
  notes?: string;
  confirmImmediately: boolean;
  isAdvancePayment?: boolean;
  reimbursementExpenseId?: string;
  idempotencyKey: string;
}

export interface AddTripInput {
  name: string;
  destination: string;
  originCity?: string;
  startDate: string;
  endDate: string;
  budgetINR: number;
  coTravelers?: string[];
  heroImage?: string;
  destCoords?: { lat: number; lon: number };
  originCoords?: { lat: number; lon: number };
  country?: string;
}

export interface AddStopInput {
  dayNumber: number;
  time: string;
  title: string;
  location: string;
  kind: ItineraryStop["kind"];
  estimatedINR: number;
  durationHrs: number;
}

interface TripContextValue {
  trips: Trip[];
  activeTrip: Trip | null;
  activeTab: NavTab;
  setActiveTab: (tab: NavTab) => void;
  setActiveTripId: (id: string) => void;
  currency: CurrencyCode;
  setCurrency: (currency: CurrencyCode) => void;
  userName: string;
  setUserName: (name: string) => void;
  expenseModalOpen: boolean;
  setExpenseModalOpen: (open: boolean) => void;
  editingExpense: TripExpense | null;
  setEditingExpense: (expense: TripExpense | null) => void;
  expenseDraftPreset: ExpenseDraftPreset | null;
  openAddExpense: (preset?: ExpenseDraftPreset) => void;
  settleModalOpen: boolean;
  setSettleModalOpen: (open: boolean) => void;
  settlePreset: SettlePreset | null;
  openSettleUp: (preset?: SettlePreset) => void;
  deleteGroupId: string | null;
  setDeleteGroupId: (id: string | null) => void;
  tripModalOpen: boolean;
  setTripModalOpen: (open: boolean) => void;
  joinModalOpen: boolean;
  setJoinModalOpen: (open: boolean) => void;
  loginModalOpen: boolean;
  setLoginModalOpen: (open: boolean) => void;
  pendingJoinCode: string;
  setPendingJoinCode: (code: string) => void;
  authSession: AuthSession | null;
  isAuthenticated: boolean;
  loginWithPassword: (action: "signin" | "create", username: string, password: string) => Promise<string | undefined>;
  continueLocalOffline: () => void;
  logoutToLanding: () => void;
  isOnline: boolean;
  pendingSyncCount: number;
  isSyncingQueue: boolean;
  failedSyncOps: OutboxOperation[];
  retrySyncOp: (opId: string) => void;
  discardSyncOp: (opId: string) => void;
  sessionNeedsReauth: boolean;
  addExpense: (input: AddExpenseInput) => void;
  saveExpense: (input: SaveExpenseInput, existingExpense?: TripExpense | null) => boolean;
  duplicateExpense: (expenseId: string) => void;
  recordRefundExpense: (origExpense: TripExpense, refundOrigMinor: number, notes?: string) => void;
  deleteExpense: (expenseId: string) => void;
  addExpenseComment: (expenseId: string, text: string) => void;
  editExpenseComment: (expenseId: string, commentId: string, text: string) => void;
  deleteExpenseComment: (expenseId: string, commentId: string) => void;
  openExpenseDispute: (expenseId: string, reason: string) => void;
  resolveExpenseDispute: (expenseId: string, disputeId: string, resolutionNote?: string) => void;
  recordSettlement: (input: RecordSettlementInput) => void;
  confirmSettlement: (settlementId: string) => void;
  rejectSettlement: (settlementId: string, reason?: string) => void;
  cancelSettlement: (settlementId: string) => void;
  reverseSettlement: (settlementId: string, reason?: string) => void;
  sendPaymentReminder: (fromMemberId: string, toMemberId: string, amountMinor: number) => void;
  setSimplifyDebtsPref: (enabled: boolean) => void;
  setCategoryBudget: (categoryId: string, budgetInr: number) => void;
  saveSplitPreset: (preset: SavedSplitPreset) => void;
  hydrateExpenseReceipt: (expenseId: string) => Promise<string | null>;
  hydrateSettlementProof: (settlementId: string) => Promise<string | null>;
  createCustomCategory: (input: {
    label: string;
    iconKey: CategoryIconKey;
    defaultSub?: string;
  }) => ExpenseCategoryMeta | null;
  markMemberLeft: (memberId: string) => void;
  reactivateMember: (memberId: string) => void;
  toggleTripArchived: (tripId: string, archived: boolean) => void;
  markNotificationsRead: () => void;
  addTrip: (input: AddTripInput) => Trip;
  deleteTrip: (tripId: string) => void;
  joinTripByCode: (code: string, memberName: string) => Promise<boolean>;
  regenerateJoinCode: (tripId: string) => string;
  renameTrip: (tripId: string, name: string) => void;
  updateTripNotes: (tripId: string, notes: string) => void;
  updateTripCover: (tripId: string, heroImage: string | undefined) => void;
  toggleStopDone: (dayNumber: number, stopId: string) => void;
  addStop: (input: AddStopInput, tripId?: string) => boolean;
  reorderStops: (dayNumber: number, nextStops: ItineraryStop[]) => void;
  togglePackingTask: (listId: PackingTask["listId"], taskId: string, done: boolean) => void;
  addPackingTask: (listId: PackingTask["listId"], label: string) => void;
  markSettlementPaid: (transferKey: string, settled?: boolean) => void;
  clearAllTrips: () => void;
  canInstallPWA: boolean;
  isStandalonePWA: boolean;
  promptInstallPWA: () => Promise<void>;
  getRole: (trip: Trip | null | undefined) => TripRole | null;
  isOwner: (trip: Trip | null | undefined) => boolean;
  cloudDbStatus: { available: boolean; database: string | null };
  lastCloudSyncAt: string | null;
  syncCloudTrips: () => Promise<void>;
}

const TripContext = React.createContext<TripContextValue | null>(null);

export function TripProvider({ children }: { children: React.ReactNode }) {
  const [authSession, setAuthSession] = React.useState<AuthSession | null>(loadAuthSession);
  const [isStandalonePWA, setIsStandalonePWA] = React.useState<boolean>(detectStandalonePWA);
  const [state, setState] = React.useState<PersistedState>(() =>
    loadWorkspaceState(loadAuthSession(), detectStandalonePWA())
  );
  const [activeTab, setActiveTab] = React.useState<NavTab>("home");
  const [expenseModalOpen, setExpenseModalOpen] = React.useState(false);
  const [editingExpense, setEditingExpense] = React.useState<TripExpense | null>(null);
  const [expenseDraftPreset, setExpenseDraftPreset] = React.useState<ExpenseDraftPreset | null>(null);
  const [settleModalOpen, setSettleModalOpen] = React.useState(false);
  const [settlePreset, setSettlePreset] = React.useState<SettlePreset | null>(null);
  const [deleteGroupId, setDeleteGroupId] = React.useState<string | null>(null);
  const [tripModalOpen, setTripModalOpen] = React.useState(false);
  const [initialInvite] = React.useState(() =>
    typeof window !== "undefined" ? decodeInviteFromUrl(window.location.search) : null
  );
  const [joinModalOpen, setJoinModalOpen] = React.useState(() => Boolean(initialInvite));
  const [loginModalOpen, setLoginModalOpen] = React.useState(false);
  const [pendingJoinCode, setPendingJoinCode] = React.useState(
    () => initialInvite?.code ?? ""
  );
  const [urlInviteTrip] = React.useState<Trip | null>(
    () => initialInvite?.trip ?? null
  );
  const [installEvent, setInstallEvent] =
    React.useState<BeforeInstallPromptEvent | null>(null);
  const [isOnline, setIsOnline] = React.useState<boolean>(
    typeof navigator !== "undefined" ? navigator.onLine : true
  );
  const activeWorkspaceKey = workspaceStorageKey(authSession, isStandalonePWA);
  const [pendingSyncCount, setPendingSyncCount] = React.useState<number>(
    () => readSyncQueueSync(workspaceStorageKey(loadAuthSession(), detectStandalonePWA())).length
  );
  const [failedSyncOps, setFailedSyncOps] = React.useState<OutboxOperation[]>(
    () => readFailedSyncOpsSync(workspaceStorageKey(loadAuthSession(), detectStandalonePWA()))
  );
  const [sessionNeedsReauth, setSessionNeedsReauth] = React.useState(false);
  const [isSyncingQueue, setIsSyncingQueue] = React.useState(false);
  const [lastCloudSyncAt, setLastCloudSyncAt] = React.useState<string | null>(null);
  const [cloudDbStatus, setCloudDbStatus] = React.useState<{
    available: boolean;
    database: string | null;
  }>({
    available: import.meta.env.VITE_TREKKO_CLOUD_DB === "true",
    database: import.meta.env.VITE_TREKKO_CLOUD_DB === "true" ? "trekko-db" : null,
  });

  const channelRef = React.useRef<BroadcastChannel | null>(null);
  const resolvedGeoIdsRef = React.useRef(new Set<string>());
  const lastCloudPollRef = React.useRef<number>(0);
  const cloudPullInFlightRef = React.useRef(false);
  const mutationEpochRef = React.useRef<number>(0);
  const tripsRef = React.useRef(state.trips);
  const activeWorkspaceKeyRef = React.useRef<string | null>(activeWorkspaceKey);
  React.useEffect(() => {
    tripsRef.current = state.trips;
  }, [state.trips]);

  const isAuthenticated = Boolean(authSession) || isStandalonePWA;
  const isCloudAccount = authSession?.mode === "account";
  const requesterIdentity = React.useMemo(
    () => requesterIdForSession(authSession, isStandalonePWA),
    [authSession, isStandalonePWA]
  );
  const requesterIdentityRef = React.useRef<string | null>(requesterIdentity);
  React.useEffect(() => {
    activeWorkspaceKeyRef.current = activeWorkspaceKey;
    requesterIdentityRef.current = requesterIdentity;
  }, [activeWorkspaceKey, requesterIdentity]);

  const getRole = React.useCallback(
    (trip: Trip | null | undefined): TripRole | null => {
      if (!trip) return null;
      return resolveTripRole(trip, requesterIdentity ?? state.userName);
    },
    [requesterIdentity, state.userName]
  );

  const isOwner = React.useCallback(
    (trip: Trip | null | undefined): boolean => {
      if (!trip) return false;
      return isTripOwner(trip, requesterIdentity ?? state.userName);
    },
    [requesterIdentity, state.userName]
  );

  const drainSyncQueue = React.useCallback(async (announce = false) => {
    const wsKey = activeWorkspaceKeyRef.current;
    const expectedReq = requesterIdentityRef.current;
    if (!isCloudAccount) {
      setPendingSyncCount(0);
      return;
    }
    const queue = await loadSyncQueue(wsKey);
    if (activeWorkspaceKeyRef.current !== wsKey) return;
    setPendingSyncCount(queue.length);
    if (queue.length === 0) return;
    if (typeof navigator !== "undefined" && !navigator.onLine) return;

    const prevFailedIds = new Set(readFailedSyncOpsSync(wsKey).map((o) => o.opId));
    setIsSyncingQueue(true);
    try {
      const res = await flushSyncQueue((progress) => {
        if (activeWorkspaceKeyRef.current !== wsKey) return;
        setPendingSyncCount(progress.remaining);
        setFailedSyncOps(readFailedSyncOpsSync(wsKey));
        if (progress.lastSyncedTrip) {
          const synced = progress.lastSyncedTrip;
          const hasMoreForTrip = readSyncQueueSync(wsKey).some((op) => op.tripId === synced.id);
          setCloudDbStatus((prev) =>
            prev.available ? prev : { available: true, database: "trekko-db" }
          );
          if (!hasMoreForTrip && requesterIdentityRef.current === expectedReq) {
            setState((prev) => {
              if (prev.workspaceKey !== wsKey) return prev;
              const nextTrips = prev.trips.map((t) => {
                if (t.id !== synced.id) return t;
                const localExpMap = new Map((t.expenses ?? []).map((e) => [e.id, e]));
                const localStlMap = new Map((t.settlements ?? []).map((s) => [s.id, s]));
                const localized = localizeTripForUser(synced, expectedReq, prev.userName);
                return {
                  ...localized,
                  destCoords: synced.destCoords ?? t.destCoords,
                  originCoords: synced.originCoords ?? t.originCoords,
                  expenses: localized.expenses.map((exp) => {
                    if (exp.receipt?.hasDataUrl && !exp.receipt.dataUrl) {
                      const cachedData = localExpMap.get(exp.id)?.receipt?.dataUrl;
                      if (cachedData) return { ...exp, receipt: { ...exp.receipt, dataUrl: cachedData } };
                    }
                    return exp;
                  }),
                  settlements: (localized.settlements ?? []).map((st) => {
                    if (st.hasProofDataUrl && !st.proofDataUrl) {
                      const cachedProof = localStlMap.get(st.id)?.proofDataUrl;
                      if (cachedProof) return { ...st, proofDataUrl: cachedProof };
                    }
                    return st;
                  }),
                };
              });
              tripsRef.current = nextTrips;
              return { ...prev, trips: nextTrips };
            });
          }
        }
      }, wsKey);
      if (activeWorkspaceKeyRef.current !== wsKey) return;
      setPendingSyncCount(res.remaining);
      const latestFailed = readFailedSyncOpsSync(wsKey);
      setFailedSyncOps(latestFailed);
      const newlyFailed = latestFailed.filter((op) => !prevFailedIds.has(op.opId));
      if (newlyFailed.length > 0) {
        const firstErr = newlyFailed[0]?.lastError;
        toast.error(
          firstErr
            ? `Could not sync: ${firstErr}`
            : `${newlyFailed.length} operation(s) failed to sync`
        );
      } else if (latestFailed.length > 0 && announce) {
        toast.error(
          `${latestFailed.length} offline operation(s) require review or retry`
        );
      } else if (announce && res.sent > 0 && res.remaining === 0) {
        toast.success(
          `Online · Synced ${res.sent} offline change${res.sent === 1 ? "" : "s"} one by one`
        );
      }
    } finally {
      setIsSyncingQueue(false);
    }
  }, [isCloudAccount]);

  // Persist only when state's own workspaceKey matches the active account key.
  React.useEffect(() => {
    const key = workspaceStorageKey(authSession, isStandalonePWA);
    if (!key || state.workspaceKey !== key) return;
    try {
      window.localStorage.setItem(key, JSON.stringify(state));
    } catch {
      // Ignore storage quota errors
    }
  }, [authSession, isStandalonePWA, state]);

  const pullCloudWorkspace = React.useCallback(
    async (opts?: {
      silent?: boolean;
      announceNewMembers?: boolean;
    }): Promise<boolean> => {
      if (!isCloudAccount) {
        return false;
      }
      if (typeof navigator !== "undefined" && !navigator.onLine) {
        if (!opts?.silent) {
          toast.error("You are offline — changes remain queued locally");
        }
        return false;
      }
      const reqId = requesterIdentityRef.current;
      const expectedWsKey = activeWorkspaceKeyRef.current;
      if (!reqId || !expectedWsKey) return false;
      if (cloudPullInFlightRef.current) return false;
      cloudPullInFlightRef.current = true;
      try {
        await drainSyncQueue(false);
        if (
          activeWorkspaceKeyRef.current !== expectedWsKey ||
          readSyncQueueSync(expectedWsKey).length > 0
        ) {
          return false;
        }

        const health = await cloudCheckHealth();
        if (!health?.ok) {
          setCloudDbStatus({ available: false, database: null });
          if (!opts?.silent) {
            toast.error("Cloudflare D1 is unreachable right now");
          }
          return false;
        }
        setCloudDbStatus({ available: true, database: health.database });

        const pullStartEpoch = mutationEpochRef.current;
        const { trips: remoteTrips, unauthorized } = await cloudFetchMyTrips(
          authSession?.token,
          reqId
        );
        if (activeWorkspaceKeyRef.current !== expectedWsKey) {
          return false;
        }
        if (unauthorized) {
          if (authSession?.mode === "account") {
            setSessionNeedsReauth(true);
          }
          return false;
        }
        setSessionNeedsReauth(false);
        if (!remoteTrips) {
          if (!opts?.silent) {
            toast.error("Could not refresh workspace from cloud");
          }
          return false;
        }

        // Abort applying stale remote snapshot if a local mutation happened or queued while fetching
        if (
          readSyncQueueSync(expectedWsKey).length > 0 ||
          mutationEpochRef.current !== pullStartEpoch ||
          activeWorkspaceKeyRef.current !== expectedWsKey
        ) {
          return false;
        }

        lastCloudPollRef.current = Date.now();
        const displayName = state.userName;
        const localizedRemote = remoteTrips.map((t) =>
          localizeTripForUser(t, reqId, displayName)
        );

        if (opts?.announceNewMembers) {
          for (const rt of localizedRemote) {
            const prevTrip = tripsRef.current.find((t) => t.id === rt.id);
            if (!prevTrip) continue;
            const prevKeys = new Set(
              prevTrip.members
                .flatMap((m) => [m.id, m.username?.toLowerCase()])
                .filter(Boolean) as string[]
            );
            const joinedNow = rt.members.filter(
              (m) =>
                !m.isSelf &&
                m.status !== "left" &&
                !prevKeys.has(m.id) &&
                !(m.username && prevKeys.has(m.username.toLowerCase()))
            );
            for (const member of joinedNow) {
              toast.success(`${member.name} joined ${rt.name}`);
            }
          }
        }

        setState((prev) => {
          if (prev.workspaceKey !== expectedWsKey) return prev;
          const localById = new Map(prev.trips.map((t) => [t.id, t]));
          const pendingCreates = readSyncQueueSync(expectedWsKey)
            .filter((op) => op.type === "create_trip" && op.payload)
            .map((op) => op.payload as Trip)
            .filter((t) => resolveTripRole(t, reqId) !== null);
          const remoteIdSet = new Set(localizedRemote.map((t) => t.id));
          const merged = [
            ...pendingCreates.filter((t) => !remoteIdSet.has(t.id)),
            ...localizedRemote.map((rt) => {
              const localMatch = localById.get(rt.id);
              const localExpMap = new Map((localMatch?.expenses ?? []).map((e) => [e.id, e]));
              const localStlMap = new Map((localMatch?.settlements ?? []).map((s) => [s.id, s]));
              return {
                ...rt,
                destCoords: rt.destCoords ?? localMatch?.destCoords,
                originCoords: rt.originCoords ?? localMatch?.originCoords,
                expenses: rt.expenses.map((exp) => {
                  if (exp.receipt?.hasDataUrl && !exp.receipt.dataUrl) {
                    const cachedData = localExpMap.get(exp.id)?.receipt?.dataUrl;
                    if (cachedData) {
                      return { ...exp, receipt: { ...exp.receipt, dataUrl: cachedData } };
                    }
                  }
                  return exp;
                }),
                settlements: (rt.settlements ?? []).map((st) => {
                  if (st.hasProofDataUrl && !st.proofDataUrl) {
                    const cachedProof = localStlMap.get(st.id)?.proofDataUrl;
                    if (cachedProof) return { ...st, proofDataUrl: cachedProof };
                  }
                  return st;
                }),
              };
            }),
          ];
          tripsRef.current = merged;
          const nextActive =
            prev.activeTripId && merged.some((t) => t.id === prev.activeTripId)
              ? prev.activeTripId
              : merged[0]?.id ?? null;
          return {
            ...prev,
            trips: merged,
            activeTripId: nextActive,
          };
        });
        setLastCloudSyncAt(new Date().toISOString());
        if (!opts?.silent) {
          toast.success(`Synced with Cloudflare D1 (${health.database})`);
        }
        return true;
      } finally {
        cloudPullInFlightRef.current = false;
      }
    },
    [authSession?.mode, authSession?.token, drainSyncQueue, isCloudAccount, state.userName]
  );

  // Hydrate workspace from Cloudflare D1 on mount & account switch
  React.useEffect(() => {
    if (!isAuthenticated || !isCloudAccount || !requesterIdentity) return;
    let active = true;
    void (async () => {
      if (!active) return;
      await pullCloudWorkspace({
        silent: true,
        announceNewMembers: false,
      });
    })();
    return () => {
      active = false;
    };
  }, [isAuthenticated, isCloudAccount, requesterIdentity, pullCloudWorkspace]);

  // Live background sync so newly joined members appear at runtime without reload
  React.useEffect(() => {
    if (!isAuthenticated || !isCloudAccount || !requesterIdentity) return;
    const maybePoll = () => {
      if (typeof document !== "undefined" && document.hidden) return;
      if (typeof navigator !== "undefined" && !navigator.onLine) return;
      if (Date.now() - lastCloudPollRef.current < 2500) return;
      void pullCloudWorkspace({ silent: true, announceNewMembers: true });
    };
    const intervalId = window.setInterval(maybePoll, 4000);
    const onFocus = () => maybePoll();
    const onVisibility = () => {
      if (!document.hidden) maybePoll();
    };
    window.addEventListener("focus", onFocus);
    window.addEventListener("pageshow", onFocus);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.clearInterval(intervalId);
      window.removeEventListener("focus", onFocus);
      window.removeEventListener("pageshow", onFocus);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [isAuthenticated, isCloudAccount, requesterIdentity, pullCloudWorkspace]);

  React.useEffect(() => {
    const onBeforeInstall = (e: Event) => {
      e.preventDefault();
      setInstallEvent(e as BeforeInstallPromptEvent);
    };
    const onInstalled = () => {
      setInstallEvent(null);
      setIsStandalonePWA(detectStandalonePWA());
      toast.success("Trekko installed. Open it from your home screen.");
    };
    const handleOnline = () => {
      setIsOnline(true);
      void drainSyncQueue(true).then(() =>
        pullCloudWorkspace({ silent: true, announceNewMembers: true })
      );
    };
    const handleOffline = () => {
      setIsOnline(false);
    };

    window.addEventListener("beforeinstallprompt", onBeforeInstall);
    window.addEventListener("appinstalled", onInstalled);
    window.addEventListener("online", handleOnline);
    window.addEventListener("offline", handleOffline);

    if ("BroadcastChannel" in window) {
      const ch = new BroadcastChannel(SYNC_CHANNEL_NAME);
      channelRef.current = ch;
      ch.onmessage = (evt) => {
        const msg = evt.data as { type?: string; trip?: Trip };
        if (msg?.type === "trip-updated" && msg.trip) {
          const updated = msg.trip;
          if (requesterIdentity && resolveTripRole(updated, requesterIdentity) === null) {
            return;
          }
          if (readSyncQueueSync(activeWorkspaceKeyRef.current).some((op) => op.tripId === updated.id)) return;
          setState((prev) => {
            if (!prev.trips.some((t) => t.id === updated.id)) return prev;
            const localized = localizeTripForUser(updated, requesterIdentity, prev.userName);
            return {
              ...prev,
              trips: prev.trips.map((t) => (t.id === updated.id ? localized : t)),
            };
          });
        }
      };
    }

    return () => {
      window.removeEventListener("beforeinstallprompt", onBeforeInstall);
      window.removeEventListener("appinstalled", onInstalled);
      window.removeEventListener("online", handleOnline);
      window.removeEventListener("offline", handleOffline);
      channelRef.current?.close();
    };
  }, [drainSyncQueue, pullCloudWorkspace, requesterIdentity, urlInviteTrip]);

  const visibleTrips = React.useMemo(
    () => state.trips.filter((trip) => !trip.members.some((member) => member.isSelf && member.status === "left")),
    [state.trips]
  );
  const activeTrip = React.useMemo(
    () => visibleTrips.find((trip) => trip.id === state.activeTripId) ?? visibleTrips[0] ?? null,
    [visibleTrips, state.activeTripId]
  );

  const broadcastTrip = React.useCallback(
    (trip: Trip, skipCloudSync = false) => {
      if (!skipCloudSync && isCloudAccount) {
        const nextQueue = enqueueSyncOperation("update_trip", trip.id, trip, {
          workspaceKey: activeWorkspaceKeyRef.current ?? undefined,
        });
        setPendingSyncCount(nextQueue.length);
        void drainSyncQueue(false);
      }
      try {
        channelRef.current?.postMessage({ type: "trip-updated", trip });
      } catch {
        // Ignore closed channel
      }
    },
    [drainSyncQueue, isCloudAccount]
  );

  const commitTripUpdate = React.useCallback(
    (targetTripId: string, buildNext: (trip: Trip) => Trip | null): Trip | null => {
      const currentTrip = tripsRef.current.find((t) => t.id === targetTripId);
      if (!currentTrip) return null;
      const nextTrip = buildNext(currentTrip);
      if (!nextTrip) return null;
      mutationEpochRef.current += 1;
      tripsRef.current = tripsRef.current.map((t) =>
        t.id === targetTripId ? nextTrip : t
      );
      setState((prev) => ({
        ...prev,
        trips: prev.trips.map((t) => (t.id === targetTripId ? nextTrip : t)),
      }));
      return nextTrip;
    },
    []
  );

  const mutateActiveTrip = React.useCallback(
    (updater: (trip: Trip) => Trip) => {
      const targetId = activeTrip?.id;
      if (!targetId) return;
      const updatedTrip = commitTripUpdate(targetId, updater);
      if (updatedTrip) broadcastTrip(updatedTrip);
    },
    [activeTrip?.id, broadcastTrip, commitTripUpdate]
  );

  const setActiveTripId = React.useCallback((id: string) => {
    setState((prev) => ({ ...prev, activeTripId: id }));
  }, []);

  const setCurrency = React.useCallback((currency: CurrencyCode) => {
    setState((prev) => ({ ...prev, currency }));
    toast.success(`Currency switched to ${currency}`);
  }, []);

  const setUserName = React.useCallback((name: string) => {
    const clean = name.trim() || "You";
    setState((prev) => ({
      ...prev,
      userName: clean,
      trips: prev.trips.map((trip) => ({
        ...trip,
        members: trip.members.map((m) =>
          m.isSelf ? { ...m, name: clean, initials: initialsOf(clean) } : m
        ),
      })),
    }));
    toast.success("Profile updated");
  }, []);

  const enqueueTransactionalMutation = React.useCallback(
    (
      opType: "expense_action" | "settlement_action" | "notification_action",
      tripId: string,
      extra: {
        label?: string;
        expensePayload?: ExpenseOutboxPayload;
        settlementPayload?: SettlementOutboxPayload;
        notificationPayload?: NotificationOutboxPayload;
      }
    ) => {
      if (!isCloudAccount) return;
      const nextQueue = enqueueSyncOperation(opType, tripId, undefined, {
        ...extra,
        workspaceKey: activeWorkspaceKeyRef.current ?? undefined,
      });
      setPendingSyncCount(nextQueue.length);
      void drainSyncQueue(false);
    },
    [drainSyncQueue, isCloudAccount]
  );

  const retrySyncOp = React.useCallback(
    (opId: string) => {
      const res = retryFailedSyncOp(opId, activeWorkspaceKeyRef.current);
      setPendingSyncCount(res.queue.length);
      setFailedSyncOps(res.failed);
      void drainSyncQueue(true);
    },
    [drainSyncQueue]
  );

  const discardSyncOp = React.useCallback((opId: string) => {
    const nextFailed = discardFailedSyncOp(opId, activeWorkspaceKeyRef.current);
    setFailedSyncOps(nextFailed);
    toast("Discarded failed offline operation");
  }, []);

  const openAddExpense = React.useCallback((preset?: ExpenseDraftPreset) => {
    setEditingExpense(null);
    setExpenseDraftPreset(preset ?? null);
    setExpenseModalOpen(true);
  }, []);

  const openSettleUp = React.useCallback((preset?: SettlePreset) => {
    setSettlePreset(preset ?? null);
    setSettleModalOpen(true);
  }, []);

  const saveExpense = React.useCallback(
    (input: SaveExpenseInput, existingExpense?: TripExpense | null) => {
      if (!activeTrip) return false;
      const currentTrip = tripsRef.current.find((trip) => trip.id === activeTrip.id);
      if (!currentTrip) return false;
      if (existingExpense && !currentTrip.expenses.some((expense) => expense.id === existingExpense.id)) {
        return false;
      }
      if (!existingExpense && input.idempotencyKey &&
          currentTrip.expenses.some((expense) => expense.idempotencyKey === input.idempotencyKey)) {
        return true;
      }
      const now = new Date().toISOString();
      const selfMember =
        activeTrip.members.find((m) => m.isSelf) ?? activeTrip.members[0];
      const actorId = selfMember?.id ?? "usr-self";
      const actorName = selfMember?.name ?? state.userName ?? "You";
      const sortedPayers = [...input.payers].sort((a, b) => b.paidMinor - a.paidMinor);
      const primaryPayerId = sortedPayers[0]?.memberId ?? actorId;
      const amountINRMajor = Math.round(
        fromMinorUnits(
          convertMinorUnits(
            input.baseAmountMinor,
            input.baseCurrency,
            "INR",
            getDefaultExchangeRate(input.baseCurrency, "INR")
          ),
          "INR"
        )
      );

      const savedExpense: TripExpense = {
        id: existingExpense?.id ?? input.id ?? `exp-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
        title: input.title,
        notes: input.notes,
        location: input.location,
        linkedStopId: input.linkedStopId,
        category: normalizeCategoryId(input.category),
        subCategory: input.subCategory,
        amountINR: Math.max(1, amountINRMajor),
        originalAmountMinor: input.originalAmountMinor,
        originalCurrency: input.originalCurrency,
        exchangeRate: input.exchangeRate,
        rateSource: input.rateSource ?? (input.originalCurrency === input.baseCurrency ? "manual" : "static_estimate"),
        rateTimestamp: input.rateTimestamp ?? now,
        baseCurrency: input.baseCurrency,
        baseAmountMinor: input.baseAmountMinor,
        payers: input.payers,
        paidById: primaryPayerId,
        splitMethod: input.splitMethod,
        splitType: legacySplitTypeFromMethod(input.splitMethod),
        splitWithIds: input.splitWithIds,
        shares: input.shares,
        itemizedBill: input.itemizedBill,
        isPersonal: input.isPersonal,
        isPrivate: input.isPrivate,
        isReimbursement: input.isReimbursement,
        reimbursementStatus: input.isReimbursement
          ? existingExpense?.reimbursementStatus ?? "requested"
          : undefined,
        reimbursedMinor: input.isReimbursement
          ? existingExpense?.reimbursedMinor ?? 0
          : undefined,
        reimbursementNotes: input.reimbursementNotes,
        isRefund: input.isRefund,
        refundOfExpenseId: input.refundOfExpenseId,
        receipt: input.receipt,
        comments: existingExpense?.comments ?? [],
        disputes: existingExpense?.disputes ?? [],
        versionHistory: existingExpense
          ? [
              {
                version: existingExpense.version ?? 1,
                editedById: actorId,
                editedByName: actorName,
                editedAt: now,
                summary: `Updated from ${formatMinorMoney(existingExpense.baseAmountMinor ?? 0, input.baseCurrency)} (${existingExpense.splitMethod ?? "equal"})`,
                previousAmountMinor: existingExpense.baseAmountMinor,
                previousSplitMethod: existingExpense.splitMethod,
              },
              ...(existingExpense.versionHistory ?? []),
            ]
          : [],
        dayNumber: input.dayNumber,
        expenseAt: input.expenseAt,
        dateLabel: new Date(input.expenseAt).toLocaleDateString("en-GB", {
          day: "numeric",
          month: "short",
        }),
        createdById: existingExpense?.createdById ?? actorId,
        createdAt: existingExpense?.createdAt ?? now,
        updatedAt: now,
        version: existingExpense ? (existingExpense.version ?? 1) + 1 : 1,
        idempotencyKey:
          existingExpense?.idempotencyKey ??
          input.idempotencyKey ??
          `exp-idem-${Date.now()}-${Math.floor(Math.random() * 10000)}`,
      };

      const isEdit = Boolean(existingExpense);
      const actionType = isEdit
        ? existingExpense?.splitMethod !== savedExpense.splitMethod
          ? "split_method_changed"
          : "expense_edited"
        : savedExpense.isRefund
          ? "expense_refunded"
          : savedExpense.isReimbursement
            ? "reimbursement_requested"
            : "expense_added";

      const log: ExpenseActivityEntry = {
        id: `act-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
        action: actionType,
        actorId,
        actorName,
        summary: isEdit
          ? `Updated “${savedExpense.title}” (${savedExpense.splitMethod})`
          : savedExpense.isRefund
            ? `Logged refund “${savedExpense.title}”`
            : `Added “${savedExpense.title}” (${savedExpense.splitMethod})`,
        expenseId: savedExpense.id,
        amountDeltaMinor: savedExpense.baseAmountMinor,
        currency: input.baseCurrency,
        createdAt: now,
      };

      const notif: TripNotification = {
        id: `notif-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
        kind: savedExpense.isReimbursement
          ? "reimbursement_requested"
          : isEdit
            ? "share_changed"
            : "expense_added",
        title: isEdit ? `Updated expense: ${savedExpense.title}` : `New expense: ${savedExpense.title}`,
        body: `${actorName} logged ${savedExpense.title} on Day ${savedExpense.dayNumber}`,
        recipientIds: savedExpense.isPrivate ? [actorId] : savedExpense.splitWithIds,
        relatedId: savedExpense.id,
        read: false,
        readByIds: [],
        createdAt: now,
      };

      let triggeredBudgetWarning: string | null = null;
      const updatedTripRef = commitTripUpdate(activeTrip.id, (trip) => {
        const prevLedger = computeFinancialLedger(trip);
        const nextExpenses = isEdit
          ? trip.expenses.map((e) => (e.id === savedExpense.id ? savedExpense : e))
          : [savedExpense, ...trip.expenses];

        const candidateTrip: Trip = {
          ...trip,
          expenses: nextExpenses,
          activityLogs: [log, ...(trip.activityLogs ?? [])],
          notifications: [notif, ...(trip.notifications ?? [])],
        };

        const nextLedger = computeFinancialLedger(candidateTrip);
        if (nextLedger.tripBudgetBaseMinor > 0 && !savedExpense.isPersonal) {
          const prevPct =
            prevLedger.totalSharedSpentBaseMinor / nextLedger.tripBudgetBaseMinor;
          const nextPct =
            nextLedger.totalSharedSpentBaseMinor / nextLedger.tripBudgetBaseMinor;
          if (nextPct >= 1 && prevPct < 1) {
            triggeredBudgetWarning = `${trip.name} exceeded its trip budget!`;
          } else if (nextPct >= 0.85 && prevPct < 0.85) {
            triggeredBudgetWarning = `${trip.name} has crossed 85% of its trip budget.`;
          }
        }

        if (triggeredBudgetWarning) {
          candidateTrip.notifications = [
            {
              id: `notif-bgt-${Date.now()}`,
              kind: "budget_warning",
              title: "Budget threshold alert",
              body: triggeredBudgetWarning,
              recipientIds: trip.members.map((m) => m.id),
              relatedId: trip.id,
              read: false,
              createdAt: now,
            },
            ...(candidateTrip.notifications ?? []),
          ];
        }

        return candidateTrip;
      });

      if (!updatedTripRef) return false;
      broadcastTrip(updatedTripRef, true);
      enqueueTransactionalMutation("expense_action", activeTrip.id, {
        label: isEdit ? `Edit ${savedExpense.title}` : `Add ${savedExpense.title}`,
        expensePayload: {
          action: isEdit ? "update" : "create",
          expense: savedExpense,
          expectedVersion: existingExpense?.version,
        },
      });

      if (triggeredBudgetWarning) {
        toast.warning(triggeredBudgetWarning);
      } else {
        toast.success(
          isEdit
            ? `Updated “${savedExpense.title}”`
            : `Added “${savedExpense.title}” to ${activeTrip.name}`
        );
      }
      return true;
    },
    [activeTrip, broadcastTrip, commitTripUpdate, enqueueTransactionalMutation, state.userName]
  );

  const addExpense = React.useCallback(
    (input: AddExpenseInput) => {
      if (!activeTrip) return;
      const baseCurrency = activeTrip.baseCurrency ?? "INR";
      const baseMinor = toMinorUnits(input.amountINR, baseCurrency);
      const ids = input.splitWithIds.length > 0 ? input.splitWithIds : [input.paidById];
      const equal = Math.floor(baseMinor / ids.length);
      let rem = baseMinor - equal * ids.length;
      const shares: ExpenseParticipantShare[] = ids.map((id) => {
        const extra = rem > 0 ? 1 : 0;
        if (rem > 0) rem -= 1;
        return {
          memberId: id,
          shareMinor: equal + extra,
          percentBps: input.customShares?.[id] !== undefined ? Math.round(input.customShares[id] * 100) : undefined,
          included: true,
        };
      });

      saveExpense({
        title: input.title,
        category: input.category,
        subCategory: input.subCategory,
        originalCurrency: baseCurrency,
        originalAmountMinor: baseMinor,
        exchangeRate: 1,
        baseCurrency,
        baseAmountMinor: baseMinor,
        payers: [{ memberId: input.paidById, paidMinor: baseMinor }],
        splitMethod: input.splitType === "custom" ? "percent" : "equal",
        shares,
        splitWithIds: ids,
        dayNumber: input.dayNumber,
        expenseAt: new Date().toISOString(),
        isPersonal: false,
        isPrivate: false,
        isReimbursement: false,
      });
    },
    [activeTrip, saveExpense]
  );

  const deleteExpense = React.useCallback(
    (expenseId: string) => {
      if (!activeTrip) return;
      const targetTripId = activeTrip.id;
      let removed: TripExpense | undefined;
      const now = new Date().toISOString();
      const selfMember = activeTrip.members.find((m) => m.isSelf) ?? activeTrip.members[0];

      const updatedTripRef = commitTripUpdate(targetTripId, (trip) => {
        removed = trip.expenses.find((e) => e.id === expenseId);
        if (!removed) return null;
        const log: ExpenseActivityEntry = {
          id: `act-${Date.now()}`,
          action: "expense_deleted",
          actorId: selfMember?.id ?? "usr-self",
          actorName: selfMember?.name ?? "You",
          summary: `Deleted “${removed.title}”`,
          expenseId: removed.id,
          createdAt: now,
        };
        return {
          ...trip,
          expenses: trip.expenses.filter((e) => e.id !== expenseId),
          activityLogs: [log, ...(trip.activityLogs ?? [])],
        };
      });

      if (removed && updatedTripRef) {
        broadcastTrip(updatedTripRef, true);
        enqueueTransactionalMutation("expense_action", targetTripId, {
          label: `Delete ${removed.title}`,
          expensePayload: { action: "delete", expenseId },
        });
        const snapshot: TripExpense = {
          ...removed,
          id: `exp-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
          idempotencyKey: `exp-undo-${Date.now()}-${Math.floor(Math.random() * 10000)}`,
          version: 1,
        };
        toast(`Removed “${removed.title}”`, {
          action: {
            label: "Undo",
            onClick: () => {
              const restoredTrip = commitTripUpdate(targetTripId, (trip) => ({
                ...trip,
                expenses: [snapshot, ...trip.expenses],
              }));
              if (restoredTrip) {
                broadcastTrip(restoredTrip, true);
                enqueueTransactionalMutation("expense_action", targetTripId, {
                  label: `Restore ${snapshot.title}`,
                  expensePayload: { action: "create", expense: snapshot },
                });
              }
            },
          },
        });
      }
    },
    [activeTrip, broadcastTrip, commitTripUpdate, enqueueTransactionalMutation]
  );

  const duplicateExpense = React.useCallback(
    (expenseId: string) => {
      if (!activeTrip) return;
      const source = activeTrip.expenses.find((e) => e.id === expenseId);
      if (!source) return;
      const now = new Date().toISOString();
      const selfMember = activeTrip.members.find((m) => m.isSelf) ?? activeTrip.members[0];
      const dupStamp = `${Date.now()}-${Math.floor(Math.random() * 10000)}`;
      const dup: TripExpense = {
        ...source,
        id: `exp-${dupStamp}`,
        title: `${source.title} (Copy)`,
        itemizedBill: source.itemizedBill
          ? {
              ...source.itemizedBill,
              items: source.itemizedBill.items.map((it, idx) => ({
                ...it,
                id: `item-${dupStamp}-${idx}`,
                assignedToIds: [...it.assignedToIds],
                weightByMemberId: it.weightByMemberId
                  ? { ...it.weightByMemberId }
                  : undefined,
              })),
            }
          : undefined,
        createdById: selfMember?.id ?? source.createdById,
        createdAt: now,
        updatedAt: now,
        expenseAt: now,
        comments: [],
        disputes: [],
        versionHistory: [],
        version: 1,
        idempotencyKey: `exp-dup-${dupStamp}`,
      };
      const log: ExpenseActivityEntry = {
        id: `act-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
        action: "expense_duplicated",
        actorId: selfMember?.id ?? "usr-self",
        actorName: selfMember?.name ?? "You",
        summary: `Duplicated “${source.title}”`,
        expenseId: dup.id,
        createdAt: now,
      };
      const nextTripRef = commitTripUpdate(activeTrip.id, (t) => ({
        ...t,
        expenses: [dup, ...t.expenses],
        activityLogs: [log, ...(t.activityLogs ?? [])],
      }));
      if (nextTripRef) {
        broadcastTrip(nextTripRef, true);
        enqueueTransactionalMutation("expense_action", activeTrip.id, {
          label: `Duplicate ${source.title}`,
          expensePayload: { action: "create", expense: dup },
        });
        toast.success(`Duplicated “${source.title}”`);
      }
    },
    [activeTrip, broadcastTrip, commitTripUpdate, enqueueTransactionalMutation]
  );

  const recordRefundExpense = React.useCallback(
    (origExpense: TripExpense, refundOrigMinor: number, notes?: string) => {
      if (!activeTrip || refundOrigMinor <= 0) return;
      const baseCurrency = activeTrip.baseCurrency ?? "INR";
      const origCurrency = origExpense.originalCurrency ?? baseCurrency;
      const origTotal = Math.max(1, origExpense.originalAmountMinor ?? origExpense.baseAmountMinor ?? 1);
      const clampedOrig = Math.min(origTotal, Math.round(refundOrigMinor));
      const exchangeRate = origExpense.exchangeRate ?? 1;
      const refundBaseMinor = convertMinorUnits(clampedOrig, origCurrency, baseCurrency, exchangeRate);

      // Proportional payers & shares scaled to the refund amount
      const payersOrigTotal = Math.max(
        1,
        (origExpense.payers ?? []).reduce((a, p) => a + p.paidMinor, 0)
      );
      const refundPayers: ExpensePayer[] = (origExpense.payers ?? []).map((p, idx, arr) => {
        if (idx === arr.length - 1) {
          const prevSum = arr
            .slice(0, idx)
            .reduce((s, item) => s + Math.round((refundBaseMinor * item.paidMinor) / payersOrigTotal), 0);
          return { memberId: p.memberId, paidMinor: Math.max(0, refundBaseMinor - prevSum) };
        }
        return {
          memberId: p.memberId,
          paidMinor: Math.round((refundBaseMinor * p.paidMinor) / payersOrigTotal),
        };
      });

      const includedShares = (origExpense.shares ?? []).filter((s) => s.included && s.shareMinor > 0);
      const sharesOrigTotal = Math.max(
        1,
        includedShares.reduce((a, s) => a + s.shareMinor, 0)
      );
      const refundShares: ExpenseParticipantShare[] = includedShares.map((s, idx, arr) => {
        if (idx === arr.length - 1) {
          const prevSum = arr
            .slice(0, idx)
            .reduce((sum, item) => sum + Math.round((refundBaseMinor * item.shareMinor) / sharesOrigTotal), 0);
          return {
            memberId: s.memberId,
            shareMinor: Math.max(0, refundBaseMinor - prevSum),
            exactMinor: Math.max(0, clampedOrig - arr.slice(0, idx).reduce((sum, it) => sum + Math.round((clampedOrig * it.shareMinor) / sharesOrigTotal), 0)),
            included: true,
          };
        }
        return {
          memberId: s.memberId,
          shareMinor: Math.round((refundBaseMinor * s.shareMinor) / sharesOrigTotal),
          exactMinor: Math.round((clampedOrig * s.shareMinor) / sharesOrigTotal),
          included: true,
        };
      });

      saveExpense({
        title: `Refund: ${origExpense.title}`,
        notes: notes?.trim() || `Refund against “${origExpense.title}”`,
        category: origExpense.category,
        subCategory: origExpense.subCategory,
        expenseAt: new Date().toISOString(),
        dayNumber: origExpense.dayNumber,
        originalCurrency: origCurrency,
        originalAmountMinor: clampedOrig,
        exchangeRate,
        rateSource: origExpense.rateSource ?? "manual",
        baseCurrency,
        baseAmountMinor: refundBaseMinor,
        payers: refundPayers,
        splitMethod: "exact",
        shares: refundShares,
        splitWithIds: includedShares.map((s) => s.memberId),
        isPersonal: Boolean(origExpense.isPersonal),
        isPrivate: Boolean(origExpense.isPrivate),
        isReimbursement: false,
        isRefund: true,
        refundOfExpenseId: origExpense.id,
      });
    },
    [activeTrip, saveExpense]
  );

  const editExpenseComment = React.useCallback(
    (expenseId: string, commentId: string, text: string) => {
      const clean = text.trim();
      if (!activeTrip || !clean) return;
      const now = new Date().toISOString();
      const nextTripRef = commitTripUpdate(activeTrip.id, (trip) => ({
        ...trip,
        expenses: trip.expenses.map((e) =>
          e.id === expenseId
            ? {
                ...e,
                comments: (e.comments ?? []).map((c) =>
                  c.id === commentId ? { ...c, text: clean, editedAt: now } : c
                ),
                updatedAt: now,
              }
            : e
        ),
      }));
      if (nextTripRef) {
        broadcastTrip(nextTripRef, true);
        enqueueTransactionalMutation("expense_action", activeTrip.id, {
          expensePayload: { action: "edit_comment", expenseId, commentId, commentText: clean },
        });
        toast.success("Comment updated");
      }
    },
    [activeTrip, broadcastTrip, commitTripUpdate, enqueueTransactionalMutation]
  );

  const deleteExpenseComment = React.useCallback(
    (expenseId: string, commentId: string) => {
      if (!activeTrip) return;
      const now = new Date().toISOString();
      const nextTripRef = commitTripUpdate(activeTrip.id, (trip) => ({
        ...trip,
        expenses: trip.expenses.map((e) =>
          e.id === expenseId
            ? {
                ...e,
                comments: (e.comments ?? []).filter((c) => c.id !== commentId),
                updatedAt: now,
              }
            : e
        ),
      }));
      if (nextTripRef) {
        broadcastTrip(nextTripRef, true);
        enqueueTransactionalMutation("expense_action", activeTrip.id, {
          expensePayload: { action: "delete_comment", expenseId, commentId },
        });
        toast.success("Comment deleted");
      }
    },
    [activeTrip, broadcastTrip, commitTripUpdate, enqueueTransactionalMutation]
  );

  const openExpenseDispute = React.useCallback(
    (expenseId: string, reason: string) => {
      const clean = reason.trim();
      if (!activeTrip || !clean) return;
      const now = new Date().toISOString();
      const selfMember = activeTrip.members.find((m) => m.isSelf) ?? activeTrip.members[0];
      const dispute: ExpenseDispute = {
        id: `dsp-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
        raisedById: selfMember?.id ?? "usr-self",
        raisedByName: selfMember?.name ?? state.userName ?? "You",
        reason: clean,
        status: "open",
        createdAt: now,
      };
      const nextTripRef = commitTripUpdate(activeTrip.id, (trip) => ({
        ...trip,
        expenses: trip.expenses.map((e) =>
          e.id === expenseId
            ? { ...e, disputes: [...(e.disputes ?? []), dispute], updatedAt: now }
            : e
        ),
      }));
      if (nextTripRef) {
        broadcastTrip(nextTripRef, true);
        enqueueTransactionalMutation("expense_action", activeTrip.id, {
          expensePayload: { action: "open_dispute", expenseId, disputeReason: clean },
        });
        toast.warning("Split flagged for review");
      }
    },
    [activeTrip, broadcastTrip, commitTripUpdate, enqueueTransactionalMutation, state.userName]
  );

  const resolveExpenseDispute = React.useCallback(
    (expenseId: string, disputeId: string, resolutionNote?: string) => {
      if (!activeTrip) return;
      const now = new Date().toISOString();
      const selfMember = activeTrip.members.find((m) => m.isSelf) ?? activeTrip.members[0];
      const nextTripRef = commitTripUpdate(activeTrip.id, (trip) => ({
        ...trip,
        expenses: trip.expenses.map((e) =>
          e.id === expenseId
            ? {
                ...e,
                disputes: (e.disputes ?? []).map((d) =>
                  d.id === disputeId
                    ? {
                        ...d,
                        status: "resolved" as const,
                        resolvedById: selfMember?.id ?? "usr-self",
                        resolvedByName: selfMember?.name ?? state.userName ?? "You",
                        resolvedAt: now,
                        resolutionNote: resolutionNote?.trim() || undefined,
                      }
                    : d
                ),
                updatedAt: now,
              }
            : e
        ),
      }));
      if (nextTripRef) {
        broadcastTrip(nextTripRef, true);
        enqueueTransactionalMutation("expense_action", activeTrip.id, {
          expensePayload: {
            action: "resolve_dispute",
            expenseId,
            disputeId,
            resolutionNote,
          },
        });
        toast.success("Dispute marked resolved");
      }
    },
    [activeTrip, broadcastTrip, commitTripUpdate, enqueueTransactionalMutation, state.userName]
  );

  const addExpenseComment = React.useCallback(
    (expenseId: string, text: string) => {
      const clean = text.trim();
      if (!activeTrip || !clean) return;
      const now = new Date().toISOString();
      const selfMember = activeTrip.members.find((m) => m.isSelf) ?? activeTrip.members[0];
      const comment = {
        id: `cmt-${Date.now()}`,
        authorId: selfMember?.id ?? "usr-self",
        authorName: selfMember?.name ?? state.userName ?? "You",
        text: clean,
        createdAt: now,
      };
      const nextTripRef = commitTripUpdate(activeTrip.id, (trip) => ({
        ...trip,
        expenses: trip.expenses.map((e) =>
          e.id === expenseId ? { ...e, comments: [...(e.comments ?? []), comment], updatedAt: now } : e
        ),
      }));
      if (nextTripRef) {
        broadcastTrip(nextTripRef, true);
        enqueueTransactionalMutation("expense_action", activeTrip.id, {
          expensePayload: { action: "comment", expenseId, commentText: clean },
        });
        toast.success("Comment posted");
      }
    },
    [activeTrip, broadcastTrip, commitTripUpdate, enqueueTransactionalMutation, state.userName]
  );

  const addTrip = React.useCallback(
    (input: AddTripInput): Trip => {
      const start = new Date(`${input.startDate}T12:00:00`);
      const end = new Date(`${input.endDate}T12:00:00`);
      const dayCount = Math.max(
        1,
        Math.min(14, Math.round((end.getTime() - start.getTime()) / (1000 * 60 * 60 * 24)) + 1)
      );
      const perDayBudget = Math.round(input.budgetINR / dayCount);
      const cityShort = input.destination.split(",")[0].trim() || input.destination;

      const days = Array.from({ length: dayCount }, (_, i) => {
        const d = new Date(start);
        d.setDate(start.getDate() + i);
        const iso = formatLocalDateISO(d);
        return {
          dayNumber: i + 1,
          dateISO: iso,
          dayBadge: String(d.getDate()).padStart(2, "0"),
          title:
            i === 0
              ? `Arrival in ${cityShort}`
              : i === dayCount - 1
                ? "Departure day"
                : `Day ${i + 1} in ${cityShort}`,
          subtitle: `${d.toLocaleDateString("en-GB", { weekday: "long" })} · ${cityShort}`,
          plannedBudgetINR: perDayBudget,
          stops: [],
        };
      });

      const ownerKey =
        authSession?.mode === "account"
          ? authSession.username.trim().toLowerCase()
          : requesterIdentity || "local";
      const selfName =
        (state.userName && state.userName !== "You"
          ? state.userName
          : authSession?.displayName) || "You";
      const nowISO = new Date().toISOString();
      const safeOwnerSlug = ownerKey.replace(/[^a-z0-9_-]/g, "").slice(0, 18) || "self";
      const ownerMemberId = `usr-${safeOwnerSlug}-${Date.now().toString(36).slice(-4)}`;
      const seenCoNames = new Set<string>([
        selfName.trim().toLowerCase(),
        ownerKey.toLowerCase(),
        "you",
        "traveler",
      ]);
      const extraMembers: Traveler[] = [];
      for (const rawCo of input.coTravelers ?? []) {
        const cleanCo = rawCo.trim();
        const normCo = cleanCo.toLowerCase();
        if (!cleanCo || seenCoNames.has(normCo)) continue;
        seenCoNames.add(normCo);
        extraMembers.push({
          id: `usr-${Date.now()}-${extraMembers.length}`,
          name: cleanCo,
          initials: initialsOf(cleanCo),
          role: "member" as const,
          status: "active" as const,
          joinedAt: nowISO,
        });
      }
      const members: Traveler[] = [
        {
          id: ownerMemberId,
          name: selfName,
          initials: initialsOf(selfName),
          username: ownerKey,
          role: "owner",
          isSelf: true,
          status: "active",
          joinedAt: nowISO,
        },
        ...extraMembers,
      ];

      const existingCodes = new Set<string>(state.trips.map((t) => t.joinCode));
      const joinCode = generateJoinCode(existingCodes);
      const originCity = input.originCity?.trim() || "Home";
      const hasExplicitOrigin = originCity.toLowerCase() !== "home";
      const syncDest = resolvePlaceSync(input.destination);
      const syncOrigin = hasExplicitOrigin ? resolvePlaceSync(originCity) : null;
      const destCoords =
        input.destCoords ??
        (syncDest ? { lat: syncDest.lat, lon: syncDest.lon } : undefined);
      const originCoords =
        input.originCoords ??
        (syncOrigin ? { lat: syncOrigin.lat, lon: syncOrigin.lon } : undefined);
      const todayISO = getTodayISO();
      const tripId = `trip-${Date.now()}`;

      const newTrip: Trip = {
        id: tripId,
        name: input.name,
        destination: input.destination,
        country:
          input.country ??
          syncDest?.country ??
          (input.destination.includes(",")
            ? input.destination.split(",").pop()?.trim() || ""
            : ""),
        originCity,
        originCoords,
        destCoords,
        heroImage: input.heroImage,
        startDate: input.startDate,
        endDate: input.endDate,
        status: input.endDate < todayISO ? "completed" : "upcoming",
        budgetINR: input.budgetINR,
        baseCurrency: state.currency,
        notes: "Add booking references, stay address, and local reminders here.",
        joinCode,
        ownerUsername: ownerKey,
        ownerMemberId,
        members,
        days,
        expenses: [],
        packingTasks: [],
        settledTransfers: {},
        customCategories: [],
        settlements: [],
        activityLogs: [],
        notifications: [],
        archived: false,
        reminderLastSent: {},
      };

      mutationEpochRef.current += 1;
      tripsRef.current = [newTrip, ...tripsRef.current];
      broadcastTrip(newTrip, true);
      setState((prev) => ({
        ...prev,
        trips: [newTrip, ...prev.trips],
        activeTripId: newTrip.id,
      }));
      setActiveTab("home");
      toast.success(`Trip created · Invite code ${joinCode}`);

      const createdInWsKey = activeWorkspaceKeyRef.current;
      if (isCloudAccount) {
        const nextQueue = enqueueSyncOperation("create_trip", newTrip.id, newTrip, {
          workspaceKey: createdInWsKey ?? undefined,
        });
        setPendingSyncCount(nextQueue.length);
        void drainSyncQueue(false);
      }

      // Runtime geocoding refine if exact coordinates weren't supplied
      if (!input.destCoords && syncDest?.precision !== "exact") {
        void resolvePlaceAsync(input.destination).then((resolved) => {
          if (!resolved || activeWorkspaceKeyRef.current !== createdInWsKey) return;
          resolvedGeoIdsRef.current.add(tripId);
          setState((prev) => ({
            ...prev,
            trips: prev.trips.map((t) =>
              t.id === tripId
                ? {
                    ...t,
                    destCoords: { lat: resolved.lat, lon: resolved.lon },
                    country: t.country || resolved.country,
                  }
                : t
            ),
          }));
        });
      } else if (destCoords) {
        resolvedGeoIdsRef.current.add(tripId);
      }

      if (hasExplicitOrigin && !input.originCoords && syncOrigin?.precision !== "exact") {
        void resolvePlaceAsync(originCity).then((resolved) => {
          if (!resolved || activeWorkspaceKeyRef.current !== createdInWsKey) return;
          setState((prev) => ({
            ...prev,
            trips: prev.trips.map((t) =>
              t.id === tripId
                ? { ...t, originCoords: { lat: resolved.lat, lon: resolved.lon } }
                : t
            ),
          }));
        });
      }

      return newTrip;
    },
    [authSession, broadcastTrip, drainSyncQueue, isCloudAccount, requesterIdentity, state.currency, state.trips, state.userName]
  );

  const deleteTrip = React.useCallback(
    (tripId: string) => {
      const target = state.trips.find((t) => t.id === tripId);
      if (!target) return;
      if (!isOwner(target)) {
        toast.error("Only the trip owner can delete this trip");
        return;
      }
      const wsKey = activeWorkspaceKeyRef.current ?? undefined;
      if (isCloudAccount) {
        const nextQueue = enqueueSyncOperation("delete_trip", tripId, undefined, {
          workspaceKey: wsKey,
        });
        setPendingSyncCount(nextQueue.length);
        void drainSyncQueue(false);
      }
      mutationEpochRef.current += 1;
      tripsRef.current = tripsRef.current.filter((t) => t.id !== tripId);
      setState((prev) => {
        const remaining = prev.trips.filter((t) => t.id !== tripId);
        const nextActive =
          prev.activeTripId === tripId ? remaining[0]?.id ?? null : prev.activeTripId;
        return {
          ...prev,
          trips: remaining,
          activeTripId: nextActive,
        };
      });
      toast(`Deleted “${target.name}”`, {
        action: {
          label: "Undo",
          onClick: () => {
            mutationEpochRef.current += 1;
            tripsRef.current = [target, ...tripsRef.current.filter((t) => t.id !== target.id)];
            broadcastTrip(target, true);
            if (isCloudAccount) {
              const undoQ = enqueueSyncOperation("create_trip", target.id, target, {
                workspaceKey: wsKey,
              });
              setPendingSyncCount(undoQ.length);
              void drainSyncQueue(false);
            }
            setState((prev) => ({
              ...prev,
              trips: [target, ...prev.trips.filter((t) => t.id !== target.id)],
              activeTripId: target.id,
            }));
          },
        },
      });
    },
    [broadcastTrip, drainSyncQueue, isCloudAccount, isOwner, state.trips]
  );

  const joinTripByCode = React.useCallback(
    async (rawCode: string, memberName: string): Promise<boolean> => {
      const code = normalizeJoinCode(rawCode);
      if (code.length !== 6) return false;

      const cleanMember = memberName.trim() || state.userName || "Traveler";
      const effectiveUsername =
        requesterIdentity ?? (cleanMember.toLowerCase().replace(/\s+/g, "-") || "traveler");
      const cloudRes = await cloudJoinByCode(code, cleanMember);

      if (cloudRes.status === "unauthorized") {
        setPendingJoinCode(code);
        setLoginModalOpen(true);
        toast.info("Sign in to join a cloud trip with this code");
        return false;
      }

      if (cloudRes.status === "not_found") {
        // Double check local state / URL payload in case trip was created while offline
        const offlineOnly =
          state.trips.find((t) => normalizeJoinCode(t.joinCode) === code) ??
          (urlInviteTrip && normalizeJoinCode(urlInviteTrip.joinCode) === code
            ? urlInviteTrip
            : null);
        if (!offlineOnly) {
          return false;
        }
      }

      if (cloudRes.status === "error") {
        return false;
      }

      let joinedTrip: Trip;
      let alreadyMember: boolean;

      if (cloudRes.status === "joined" && cloudRes.trip) {
        alreadyMember = Boolean(cloudRes.alreadyMember);
        joinedTrip = localizeTripForUser(cloudRes.trip, effectiveUsername, cleanMember);
        broadcastTrip(joinedTrip, true);
      } else {
        const localMatch = state.trips.find((t) => normalizeJoinCode(t.joinCode) === code);
        const urlMatch =
          urlInviteTrip && normalizeJoinCode(urlInviteTrip.joinCode) === code
            ? urlInviteTrip
            : null;
        const found = localMatch ?? urlMatch;

        if (!found) {
          return false;
        }

        const existingMember = found.members.find(
          (m) =>
            (m.username && m.username.toLowerCase() === effectiveUsername.toLowerCase()) ||
            m.id.toLowerCase() === effectiveUsername.toLowerCase() ||
            (found.ownerUsername?.toLowerCase() === effectiveUsername.toLowerCase() &&
              (m.id === found.ownerMemberId || m.role === "owner")) ||
            m.name.toLowerCase() === cleanMember.toLowerCase()
        );
        alreadyMember = Boolean(existingMember);

        const updatedMembers: Traveler[] = existingMember
          ? found.members.map((m) =>
              m.id === existingMember.id && m.status === "left"
                ? { ...m, status: "active", leftAt: undefined }
                : m
            )
          : [
              ...found.members,
              {
                id: `usr-${Date.now()}`,
                name: cleanMember,
                initials: initialsOf(cleanMember),
                username: effectiveUsername,
                role: "member" as const,
                isSelf: false,
                status: "active",
                joinedAt: new Date().toISOString(),
              },
            ];

        joinedTrip = localizeTripForUser(
          {
            ...found,
            members: updatedMembers,
            activityLogs: existingMember
              ? found.activityLogs
              : [
                  {
                    id: `act-${Date.now()}`,
                    action: "member_joined",
                    actorId: updatedMembers[updatedMembers.length - 1].id,
                    actorName: cleanMember,
                    summary: `${cleanMember} joined via code ${code}`,
                    createdAt: new Date().toISOString(),
                  },
                  ...(found.activityLogs ?? []),
                ],
          },
          effectiveUsername,
          cleanMember
        );
        broadcastTrip(joinedTrip);
      }

      mutationEpochRef.current += 1;
      tripsRef.current = tripsRef.current.some((t) => t.id === joinedTrip.id)
        ? tripsRef.current.map((t) => (t.id === joinedTrip.id ? joinedTrip : t))
        : [joinedTrip, ...tripsRef.current];

      setState((prev) => {
        const exists = prev.trips.some((t) => t.id === joinedTrip.id);
        return {
          ...prev,
          trips: exists
            ? prev.trips.map((t) => (t.id === joinedTrip.id ? joinedTrip : t))
            : [joinedTrip, ...prev.trips],
          activeTripId: joinedTrip.id,
        };
      });

      if (window.location.search.includes("join=")) {
        window.history.replaceState({}, "", window.location.pathname);
      }

      if (!authSession && !isStandalonePWA) {
        const guestSession: AuthSession = {
          username: effectiveUsername,
          displayName: cleanMember,
          mode: "local",
        };
        try {
          window.localStorage.setItem(AUTH_STORAGE_KEY, JSON.stringify(guestSession));
        } catch {
          // Ignore storage error
        }
        setAuthSession(guestSession);
      }

      setActiveTab("home");
      toast.success(
        alreadyMember
          ? `Opened ${joinedTrip.name}`
          : `${cleanMember} joined ${joinedTrip.name}`
      );
      return true;
    },
    [
      authSession,
      broadcastTrip,
      isStandalonePWA,
      requesterIdentity,
      state.trips,
      state.userName,
      urlInviteTrip,
    ]
  );

  const regenerateJoinCode = React.useCallback(
    (tripId: string): string => {
      const target = tripsRef.current.find((t) => t.id === tripId);
      if (target && !isOwner(target)) {
        toast.error("Only the trip owner can generate a new invite code");
        return "";
      }
      const existing = new Set<string>(tripsRef.current.map((t) => t.joinCode));
      const nextCode = generateJoinCode(existing);
      const updated = commitTripUpdate(tripId, (t) => ({ ...t, joinCode: nextCode }));
      if (updated) broadcastTrip(updated);
      toast.success(`New invite code: ${nextCode}`);
      return nextCode;
    },
    [broadcastTrip, commitTripUpdate, isOwner]
  );

  const renameTrip = React.useCallback(
    (tripId: string, name: string) => {
      const target = tripsRef.current.find((t) => t.id === tripId);
      if (target && !isOwner(target)) {
        toast.error("Only the trip owner can rename this trip");
        return;
      }
      const updated = commitTripUpdate(tripId, (t) => ({ ...t, name }));
      if (updated) broadcastTrip(updated);
      toast.success("Trip title updated");
    },
    [broadcastTrip, commitTripUpdate, isOwner]
  );

  const updateTripNotes = React.useCallback(
    (tripId: string, notes: string) => {
      const updated = commitTripUpdate(tripId, (t) => ({ ...t, notes }));
      if (updated) broadcastTrip(updated);
      toast.success("Trip notes saved");
    },
    [broadcastTrip, commitTripUpdate]
  );

  const updateTripCover = React.useCallback(
    (tripId: string, heroImage: string | undefined) => {
      const updated = commitTripUpdate(tripId, (t) => ({ ...t, heroImage }));
      if (updated) broadcastTrip(updated);
      toast.success(heroImage ? "Cover photo updated" : "Cover photo removed");
    },
    [broadcastTrip, commitTripUpdate]
  );

  // Runtime location recognition for any loaded/imported trip lacking coordinates or whose destination changed
  React.useEffect(() => {
    state.trips.forEach((trip) => {
      if (resolvedGeoIdsRef.current.has(trip.id)) return;
      resolvedGeoIdsRef.current.add(trip.id);

      const syncDest = resolvePlaceSync(trip.destination);
      if (!trip.destCoords && syncDest) {
        setState((prev) => ({
          ...prev,
          trips: prev.trips.map((t) =>
            t.id === trip.id
              ? {
                  ...t,
                  destCoords: { lat: syncDest.lat, lon: syncDest.lon },
                  country: t.country || syncDest.country,
                }
              : t
          ),
        }));
      }

      if (!trip.destCoords || syncDest?.precision !== "exact") {
        void resolvePlaceAsync(trip.destination).then((resolved) => {
          if (!resolved) return;
          setState((prev) => ({
            ...prev,
            trips: prev.trips.map((t) =>
              t.id === trip.id
                ? {
                    ...t,
                    destCoords: { lat: resolved.lat, lon: resolved.lon },
                    country: t.country || resolved.country,
                  }
                : t
            ),
          }));
        });
      }
    });
  }, [state.trips]);

  const toggleStopDone = React.useCallback(
    (dayNumber: number, stopId: string) => {
      mutateActiveTrip((trip) => ({
        ...trip,
        days: trip.days.map((d) =>
          d.dayNumber === dayNumber
            ? {
                ...d,
                stops: d.stops.map((s) =>
                  s.id === stopId ? { ...s, done: !s.done } : s
                ),
              }
            : d
        ),
      }));
    },
    [mutateActiveTrip]
  );

  const addStop = React.useCallback(
    (input: AddStopInput, tripId = activeTrip?.id) => {
      if (!tripId) return false;
      const stop: ItineraryStop = {
        id: `stop-${crypto.randomUUID()}`,
        time: input.time,
        title: input.title,
        location: input.location,
        kind: input.kind,
        energy: input.kind === "explore" ? 82 : input.kind === "food" ? 60 : 40,
        durationHrs: input.durationHrs,
        estimatedINR: input.estimatedINR,
        done: false,
      };
      const updated = commitTripUpdate(tripId, (trip) => !trip.days.some((day) => day.dayNumber === input.dayNumber) ? null : ({
        ...trip,
        days: trip.days.map((d) =>
          d.dayNumber === input.dayNumber
            ? {
                ...d,
                stops: [...d.stops, stop].sort((a, b) => a.time.localeCompare(b.time)),
              }
            : d
        ),
      }));
      if (!updated) {
        toast.error("This itinerary day is no longer available.");
        return false;
      }
      broadcastTrip(updated);
      toast.success(`Added “${input.title}” to Day ${input.dayNumber}`);
      return true;
    },
    [activeTrip?.id, broadcastTrip, commitTripUpdate]
  );

  const reorderStops = React.useCallback(
    (dayNumber: number, nextStops: ItineraryStop[]) => {
      mutateActiveTrip((trip) => ({
        ...trip,
        days: trip.days.map((d) =>
          d.dayNumber === dayNumber ? { ...d, stops: nextStops } : d
        ),
      }));
    },
    [mutateActiveTrip]
  );

  const togglePackingTask = React.useCallback(
    (_listId: PackingTask["listId"], taskId: string, done: boolean) => {
      mutateActiveTrip((trip) => ({
        ...trip,
        packingTasks: trip.packingTasks.map((pk) =>
          pk.id === taskId ? { ...pk, done } : pk
        ),
      }));
    },
    [mutateActiveTrip]
  );

  const addPackingTask = React.useCallback(
    (listId: PackingTask["listId"], label: string) => {
      const selfId =
        activeTrip?.members.find((m) => m.isSelf)?.id ??
        activeTrip?.members[0]?.id ??
        "usr-self";
      const task: PackingTask = {
        id: `pk-${Date.now()}`,
        listId,
        label,
        done: false,
        assigneeId: selfId,
      };
      mutateActiveTrip((trip) => ({
        ...trip,
        packingTasks: [task, ...trip.packingTasks],
      }));
      toast.success("Added to checklist");
    },
    [activeTrip?.members, mutateActiveTrip]
  );

  const recordSettlement = React.useCallback(
    (input: RecordSettlementInput) => {
      if (!activeTrip) return;
      const now = new Date().toISOString();
      const selfMember = activeTrip.members.find((m) => m.isSelf) ?? activeTrip.members[0];
      const actorId = selfMember?.id ?? "usr-self";
      const actorName = selfMember?.name ?? state.userName ?? "You";
      const fromName = activeTrip.members.find((m) => m.id === input.fromMemberId)?.name ?? "Member";
      const toName = activeTrip.members.find((m) => m.id === input.toMemberId)?.name ?? "Member";

      const canAutoConfirm =
        input.confirmImmediately &&
        (input.toMemberId === actorId || authSession?.mode === "local" || isStandalonePWA);

      const settlement: SettlementRecord = {
        id: `stl-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
        fromMemberId: input.fromMemberId,
        toMemberId: input.toMemberId,
        amountMinor: input.amountMinor,
        currency: input.currency,
        exchangeRate: input.exchangeRate,
        baseAmountMinor: input.baseAmountMinor,
        method: input.method,
        settledAt: input.settledAt || now,
        referenceId: input.referenceId,
        proofDataUrl: input.proofDataUrl,
        upiId: input.upiId,
        notes: input.notes,
        status: canAutoConfirm ? "confirmed" : "pending_confirmation",
        confirmedById: canAutoConfirm ? actorId : undefined,
        confirmedAt: canAutoConfirm ? now : undefined,
        isAdvancePayment: input.isAdvancePayment,
        reimbursementExpenseId: input.reimbursementExpenseId,
        idempotencyKey: input.idempotencyKey,
        createdById: actorId,
      };

      const log: ExpenseActivityEntry = {
        id: `act-${Date.now()}`,
        action: canAutoConfirm ? "settlement_confirmed" : "settlement_recorded",
        actorId,
        actorName,
        summary: `${fromName} ${canAutoConfirm ? "settled" : "logged pending repayment to"} ${toName}`,
        settlementId: settlement.id,
        createdAt: now,
      };

      const notif: TripNotification = {
        id: `notif-${Date.now()}`,
        kind: canAutoConfirm ? "settlement_recorded" : "settlement_confirmation_needed",
        title: canAutoConfirm
          ? `Payment settled: ${fromName} → ${toName}`
          : `Confirm repayment from ${fromName}`,
        body: `${fromName} submitted ${input.method.toUpperCase()} repayment to ${toName}.`,
        recipientIds: [input.toMemberId],
        relatedId: settlement.id,
        read: false,
        readByIds: [],
        createdAt: now,
      };

      const nextTripRef = commitTripUpdate(activeTrip.id, (trip) => {
        const dup = (trip.settlements ?? []).some(
          (s) => s.idempotencyKey === input.idempotencyKey
        );
        if (dup) return null;
        return {
          ...trip,
          settlements: [settlement, ...(trip.settlements ?? [])],
          activityLogs: [log, ...(trip.activityLogs ?? [])],
          notifications: [notif, ...(trip.notifications ?? [])],
        };
      });

      if (nextTripRef) {
        broadcastTrip(nextTripRef, true);
        enqueueTransactionalMutation("settlement_action", activeTrip.id, {
          label: `Settlement ${fromName} -> ${toName}`,
          settlementPayload: { action: "record", settlement },
        });
        toast.success(
          canAutoConfirm
            ? `Settlement confirmed (${fromName} → ${toName})`
            : `Repayment logged — awaiting recipient confirmation`
        );
      }
    },
    [activeTrip, authSession?.mode, broadcastTrip, commitTripUpdate, enqueueTransactionalMutation, isStandalonePWA, state.userName]
  );

  const confirmSettlement = React.useCallback(
    (settlementId: string) => {
      if (!activeTrip) return;
      const now = new Date().toISOString();
      const selfMember = activeTrip.members.find((m) => m.isSelf) ?? activeTrip.members[0];
      const actorId = selfMember?.id ?? "usr-self";
      const actorName = selfMember?.name ?? state.userName ?? "You";
      const existingTarget = (activeTrip.settlements ?? []).find((s) => s.id === settlementId);
      if (existingTarget && existingTarget.toMemberId !== actorId && authSession?.mode === "account") {
        toast.error("Only the payment recipient can confirm this repayment");
        return;
      }

      const nextTripRef = commitTripUpdate(activeTrip.id, (trip) => {
        const target = (trip.settlements ?? []).find((s) => s.id === settlementId);
        if (!target || target.status === "confirmed") return null;
        const fromName = trip.members.find((m) => m.id === target.fromMemberId)?.name ?? "Member";
        const toName = trip.members.find((m) => m.id === target.toMemberId)?.name ?? "Member";
        const log: ExpenseActivityEntry = {
          id: `act-${Date.now()}`,
          action: "settlement_confirmed",
          actorId,
          actorName,
          summary: `Confirmed repayment ${fromName} → ${toName}`,
          settlementId,
          createdAt: now,
        };
        return {
          ...trip,
          settlements: (trip.settlements ?? []).map((s) =>
            s.id === settlementId
              ? { ...s, status: "confirmed", confirmedById: actorId, confirmedAt: now }
              : s
          ),
          activityLogs: [log, ...(trip.activityLogs ?? [])],
        };
      });

      if (nextTripRef) {
        broadcastTrip(nextTripRef, true);
        enqueueTransactionalMutation("settlement_action", activeTrip.id, {
          settlementPayload: { action: "confirm", settlementId },
        });
        toast.success("Settlement confirmed & balances updated");
      }
    },
    [activeTrip, authSession?.mode, broadcastTrip, commitTripUpdate, enqueueTransactionalMutation, state.userName]
  );

  const rejectSettlement = React.useCallback(
    (settlementId: string, reason?: string) => {
      if (!activeTrip) return;
      const now = new Date().toISOString();
      const selfMember = activeTrip.members.find((m) => m.isSelf) ?? activeTrip.members[0];
      const actorId = selfMember?.id ?? "usr-self";
      const actorName = selfMember?.name ?? state.userName ?? "You";
      const nextTripRef = commitTripUpdate(activeTrip.id, (trip) => ({
        ...trip,
        settlements: (trip.settlements ?? []).map((s) =>
          s.id === settlementId
            ? {
                ...s,
                status: "rejected",
                rejectedById: actorId,
                rejectedAt: now,
                rejectionReason: reason?.trim() || "Payment not received",
              }
            : s
        ),
        activityLogs: [
          {
            id: `act-${Date.now()}`,
            action: "settlement_rejected",
            actorId,
            actorName,
            summary: `Rejected pending repayment`,
            settlementId,
            createdAt: now,
          },
          ...(trip.activityLogs ?? []),
        ],
      }));
      if (nextTripRef) {
        broadcastTrip(nextTripRef, true);
        enqueueTransactionalMutation("settlement_action", activeTrip.id, {
          settlementPayload: { action: "reject", settlementId, reason },
        });
        toast("Settlement rejected");
      }
    },
    [activeTrip, broadcastTrip, commitTripUpdate, enqueueTransactionalMutation, state.userName]
  );

  const cancelSettlement = React.useCallback(
    (settlementId: string) => {
      if (!activeTrip) return;
      const now = new Date().toISOString();
      const selfMember = activeTrip.members.find((m) => m.isSelf) ?? activeTrip.members[0];
      const nextTripRef = commitTripUpdate(activeTrip.id, (trip) => ({
        ...trip,
        settlements: (trip.settlements ?? []).map((s) =>
          s.id === settlementId ? { ...s, status: "cancelled", cancelledAt: now } : s
        ),
        activityLogs: [
          {
            id: `act-${Date.now()}`,
            action: "settlement_cancelled",
            actorId: selfMember?.id ?? "usr-self",
            actorName: selfMember?.name ?? "You",
            summary: "Cancelled pending settlement",
            settlementId,
            createdAt: now,
          },
          ...(trip.activityLogs ?? []),
        ],
      }));
      if (nextTripRef) {
        broadcastTrip(nextTripRef, true);
        enqueueTransactionalMutation("settlement_action", activeTrip.id, {
          settlementPayload: { action: "cancel", settlementId },
        });
        toast("Settlement cancelled");
      }
    },
    [activeTrip, broadcastTrip, commitTripUpdate, enqueueTransactionalMutation]
  );

  const reverseSettlement = React.useCallback(
    (settlementId: string, reason?: string) => {
      if (!activeTrip) return;
      const now = new Date().toISOString();
      const selfMember = activeTrip.members.find((m) => m.isSelf) ?? activeTrip.members[0];
      const actorId = selfMember?.id ?? "usr-self";
      const nextTripRef = commitTripUpdate(activeTrip.id, (trip) => ({
        ...trip,
        settlements: (trip.settlements ?? []).map((s) =>
          s.id === settlementId
            ? {
                ...s,
                status: "reversed",
                reversedById: actorId,
                reversedAt: now,
                reversalReason: reason?.trim() || "Reversed by member/owner",
              }
            : s
        ),
        activityLogs: [
          {
            id: `act-${Date.now()}`,
            action: "settlement_reversed",
            actorId,
            actorName: selfMember?.name ?? "You",
            summary: "Reversed confirmed settlement",
            settlementId,
            createdAt: now,
          },
          ...(trip.activityLogs ?? []),
        ],
      }));
      if (nextTripRef) {
        broadcastTrip(nextTripRef, true);
        enqueueTransactionalMutation("settlement_action", activeTrip.id, {
          settlementPayload: { action: "reverse", settlementId, reason },
        });
        toast("Settlement reversed & balances recalculated");
      }
    },
    [activeTrip, broadcastTrip, commitTripUpdate, enqueueTransactionalMutation]
  );

  const sendPaymentReminder = React.useCallback(
    (fromMemberId: string, toMemberId: string, amountMinor: number) => {
      if (!activeTrip) return;
      const key = `${fromMemberId}->${toMemberId}`;
      const last = activeTrip.reminderLastSent?.[key];
      const nowMs = Date.now();
      if (last && nowMs - new Date(last).getTime() < 12 * 60 * 60 * 1000) {
        toast("Reminder already sent recently (12h limit per member)");
        return;
      }
      const fromName = activeTrip.members.find((m) => m.id === fromMemberId)?.name ?? "Member";
      const toName = activeTrip.members.find((m) => m.id === toMemberId)?.name ?? "Member";
      const baseCurrency = activeTrip.baseCurrency ?? "INR";
      const notif: TripNotification = {
        id: `notif-rem-${nowMs}`,
        kind: "payment_reminder",
        title: `Friendly payment reminder`,
        body: `Reminder sent to ${fromName} for ${formatMinorMoney(amountMinor, baseCurrency)} owed to ${toName}.`,
        recipientIds: [fromMemberId],
        reminderKey: key,
        read: false,
        readByIds: [],
        createdAt: new Date(nowMs).toISOString(),
      };
      const nextTripRef = commitTripUpdate(activeTrip.id, (trip) => ({
        ...trip,
        reminderLastSent: { ...(trip.reminderLastSent ?? {}), [key]: new Date(nowMs).toISOString() },
        notifications: [notif, ...(trip.notifications ?? [])],
      }));
      if (nextTripRef) {
        broadcastTrip(nextTripRef, true);
        enqueueTransactionalMutation("notification_action", activeTrip.id, {
          notificationPayload: { action: "send_reminder", fromMemberId, toMemberId, amountMinor },
        });
        toast.success(`Reminder logged for ${fromName}`);
      }
    },
    [activeTrip, broadcastTrip, commitTripUpdate, enqueueTransactionalMutation]
  );

  const createCustomCategory = React.useCallback(
    (input: { label: string; iconKey: CategoryIconKey; defaultSub?: string }): ExpenseCategoryMeta | null => {
      const cleanLabel = input.label.trim();
      if (!activeTrip || !cleanLabel) return null;
      const slug = cleanLabel
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-|-$/g, "");
      const id = `custom-${slug || Date.now()}`;
      const selfMember = activeTrip.members.find((m) => m.isSelf) ?? activeTrip.members[0];
      const nextCat: ExpenseCategoryMeta = {
        id,
        label: cleanLabel,
        defaultSub: input.defaultSub?.trim() || "Custom category",
        iconKey: input.iconKey,
        isCustom: true,
        createdBy: selfMember?.id,
      };
      const log: ExpenseActivityEntry = {
        id: `act-${Date.now()}`,
        action: "category_created",
        actorId: selfMember?.id ?? "usr-self",
        actorName: selfMember?.name ?? "You",
        summary: `Created category “${cleanLabel}”`,
        createdAt: new Date().toISOString(),
      };
      mutateActiveTrip((trip) => ({
        ...trip,
        customCategories: [
          ...(trip.customCategories ?? []).filter((c) => c.id !== id),
          nextCat,
        ],
        activityLogs: [log, ...(trip.activityLogs ?? [])],
      }));
      toast.success(`Added category “${cleanLabel}”`);
      return nextCat;
    },
    [activeTrip, mutateActiveTrip]
  );

  const markMemberLeft = React.useCallback(
    (memberId: string) => {
      if (!activeTrip) return;
      const target = activeTrip.members.find((m) => m.id === memberId);
      if (!target || target.status === "left") return;
      if (target.isSelf && isOwner(activeTrip)) {
        toast.error("The group owner must keep ownership of the group");
        return;
      }
      if (!isOwner(activeTrip) && !target.isSelf) {
        toast.error("Only the trip owner can remove other members");
        return;
      }
      const now = new Date().toISOString();
      const selfMember = activeTrip.members.find((m) => m.isSelf) ?? activeTrip.members[0];
      const log: ExpenseActivityEntry = {
        id: `act-${Date.now()}`,
        action: "member_left",
        actorId: selfMember?.id ?? memberId,
        actorName: selfMember?.name ?? target.name,
        summary: `${target.name} left the trip (historical balances preserved)`,
        createdAt: now,
      };
      mutateActiveTrip((trip) => ({
        ...trip,
        members: trip.members.map((m) =>
          m.id === memberId ? { ...m, status: "left", leftAt: now } : m
        ),
        activityLogs: [log, ...(trip.activityLogs ?? [])],
      }));
      if (target.isSelf) {
        setActiveTab("home");
        toast.success(`Left “${activeTrip.name}”`);
      } else {
        toast(`${target.name} marked left · Past expenses & balances preserved`);
      }
    },
    [activeTrip, isOwner, mutateActiveTrip]
  );

  const reactivateMember = React.useCallback(
    (memberId: string) => {
      if (!activeTrip) return;
      if (!isOwner(activeTrip)) {
        toast.error("Only the trip owner can restore members");
        return;
      }
      const target = activeTrip.members.find((m) => m.id === memberId);
      if (!target) return;
      mutateActiveTrip((trip) => ({
        ...trip,
        members: trip.members.map((m) =>
          m.id === memberId ? { ...m, status: "active", leftAt: undefined } : m
        ),
      }));
      toast.success(`${target.name} restored to active trip members`);
    },
    [activeTrip, isOwner, mutateActiveTrip]
  );

  const toggleTripArchived = React.useCallback(
    (tripId: string, archived: boolean) => {
      const target = tripsRef.current.find((t) => t.id === tripId);
      if (!target) return;
      if (!isOwner(target)) {
        toast.error("Only the trip owner can archive or reopen this trip");
        return;
      }
      const now = new Date().toISOString();
      const selfMember = target.members.find((m) => m.isSelf) ?? target.members[0];
      const updated = commitTripUpdate(tripId, (t) => ({
        ...t,
        archived,
        status: archived ? "completed" : "upcoming",
        activityLogs: [
          {
            id: `act-${Date.now()}`,
            action: "trip_archived",
            actorId: selfMember?.id ?? "usr-self",
            actorName: selfMember?.name ?? "You",
            summary: archived ? `Completed & archived ${t.name}` : `Reopened ${t.name}`,
            createdAt: now,
          },
          ...(t.activityLogs ?? []),
        ],
      }));
      if (updated) broadcastTrip(updated);
      toast.success(archived ? `${target.name} archived` : `${target.name} reopened`);
    },
    [broadcastTrip, commitTripUpdate, isOwner]
  );

  const markNotificationsRead = React.useCallback(() => {
    if (!activeTrip) return;
    const selfId =
      activeTrip.members.find((m) => m.isSelf)?.id ??
      activeTrip.members[0]?.id ??
      "usr-self";
    const nextTripRef = commitTripUpdate(activeTrip.id, (trip) => ({
      ...trip,
      notifications: (trip.notifications ?? []).map((n) => ({
        ...n,
        readByIds: Array.from(new Set([...(n.readByIds ?? []), selfId])),
      })),
    }));
    if (nextTripRef) {
      broadcastTrip(nextTripRef, true);
      enqueueTransactionalMutation("notification_action", activeTrip.id, {
        notificationPayload: { action: "mark_read" },
      });
    }
  }, [activeTrip, broadcastTrip, commitTripUpdate, enqueueTransactionalMutation]);

  const setSimplifyDebtsPref = React.useCallback(
    (enabled: boolean) => {
      if (!activeTrip) return;
      if (!isOwner(activeTrip) && authSession?.mode === "account") {
        toast.info("Viewing debts locally — trip owner persists default group setting");
        commitTripUpdate(activeTrip.id, (t) => ({ ...t, simplifyDebts: enabled }));
        return;
      }
      mutateActiveTrip((trip) => ({ ...trip, simplifyDebts: enabled }));
    },
    [activeTrip, authSession?.mode, commitTripUpdate, isOwner, mutateActiveTrip]
  );

  const setCategoryBudget = React.useCallback(
    (categoryId: string, budgetInr: number) => {
      if (!activeTrip) return;
      if (!isOwner(activeTrip)) {
        toast.error("Only the trip owner can configure category budgets");
        return;
      }
      mutateActiveTrip((trip) => {
        const nextMap = { ...(trip.categoryBudgetsINR ?? {}) };
        if (budgetInr > 0) nextMap[categoryId] = Math.round(budgetInr);
        else delete nextMap[categoryId];
        return { ...trip, categoryBudgetsINR: nextMap };
      });
      toast.success("Category budget saved");
    },
    [activeTrip, isOwner, mutateActiveTrip]
  );

  const saveSplitPreset = React.useCallback(
    (preset: SavedSplitPreset) => {
      if (!activeTrip) return;
      mutateActiveTrip((trip) => ({
        ...trip,
        savedSplitPresets: [
          preset,
          ...(trip.savedSplitPresets ?? []).filter((p) => p.id !== preset.id),
        ].slice(0, 12),
      }));
      toast.success(`Saved split preset “${preset.name}”`);
    },
    [activeTrip, mutateActiveTrip]
  );

  const hydrateExpenseReceipt = React.useCallback(
    async (expenseId: string): Promise<string | null> => {
      if (!activeTrip) return null;
      const existing = activeTrip.expenses.find((e) => e.id === expenseId)?.receipt;
      if (existing?.dataUrl) return existing.dataUrl;
      const fetched = await cloudFetchExpenseReceipt(activeTrip.id, expenseId);
      if (!fetched?.dataUrl) return null;
      setState((prev) => ({
        ...prev,
        trips: prev.trips.map((t) =>
          t.id === activeTrip.id
            ? {
                ...t,
                expenses: t.expenses.map((e) =>
                  e.id === expenseId ? { ...e, receipt: fetched } : e
                ),
              }
            : t
        ),
      }));
      return fetched.dataUrl;
    },
    [activeTrip]
  );

  const hydrateSettlementProof = React.useCallback(
    async (settlementId: string): Promise<string | null> => {
      if (!activeTrip) return null;
      const existing = (activeTrip.settlements ?? []).find((s) => s.id === settlementId);
      if (existing?.proofDataUrl) return existing.proofDataUrl;
      const proof = await cloudFetchSettlementProof(activeTrip.id, settlementId);
      if (!proof) return null;
      setState((prev) => ({
        ...prev,
        trips: prev.trips.map((t) =>
          t.id === activeTrip.id
            ? {
                ...t,
                settlements: (t.settlements ?? []).map((s) =>
                  s.id === settlementId ? { ...s, proofDataUrl: proof } : s
                ),
              }
            : t
        ),
      }));
      return proof;
    },
    [activeTrip]
  );

  const markSettlementPaid = React.useCallback(
    (transferKey: string, settled = true) => {
      if (!activeTrip) return;
      if (settled) {
        const [fromId, toId] = transferKey.split("->");
        const ledger = computeFinancialLedger(activeTrip);
        const match = ledger.simplifiedTransfers.find((t) => t.key === transferKey);
        if (fromId && toId && match && match.amountMinor > 0) {
          recordSettlement({
            fromMemberId: fromId,
            toMemberId: toId,
            amountMinor: match.amountMinor,
            currency: activeTrip.baseCurrency ?? "INR",
            exchangeRate: 1,
            baseAmountMinor: match.amountMinor,
            method: "upi",
            settledAt: new Date().toISOString(),
            notes: "Quick slide settlement",
            confirmImmediately: true,
            idempotencyKey: `slide-${transferKey}-${Date.now()}`,
          });
          return;
        }
      }
      mutateActiveTrip((trip) => ({
        ...trip,
        settledTransfers: {
          ...trip.settledTransfers,
          [transferKey]: settled,
        },
      }));
      toast.success(settled ? "Settlement marked as paid" : "Settlement reopened");
    },
    [activeTrip, mutateActiveTrip, recordSettlement]
  );

  const clearAllTrips = React.useCallback(() => {
    const key = workspaceStorageKey(authSession, isStandalonePWA);
    clearSyncQueue(key);
    setPendingSyncCount(0);
    setFailedSyncOps([]);
    if (key) {
      window.localStorage.removeItem(key);
    }
    window.localStorage.removeItem(LEGACY_STORAGE_KEY);
    window.localStorage.removeItem("trekko-shared-trips-v1");
    tripsRef.current = [];
    setState({
      workspaceKey: key,
      trips: [],
      activeTripId: null,
      currency: state.currency,
      userName: state.userName,
    });
    setActiveTab("home");
    toast.success("Local cache cleared");
  }, [authSession, isStandalonePWA, state.currency, state.userName]);

  const activateAccount = React.useCallback((user: AuthUser, announce = true) => {
    const nextSession: AuthSession = {
      username: user.username,
      displayName: user.displayName,
      mode: "account",
    };
    const nextWsKey = workspaceStorageKey(nextSession, isStandalonePWA);
    const nextReqId = requesterIdForSession(nextSession, isStandalonePWA);
    activeWorkspaceKeyRef.current = nextWsKey;
    requesterIdentityRef.current = nextReqId;
    mutationEpochRef.current += 1;
    lastCloudPollRef.current = 0;
    setSessionNeedsReauth(false);
    try {
      window.localStorage.setItem(AUTH_STORAGE_KEY, JSON.stringify(nextSession));
      window.localStorage.removeItem(SIGNED_OUT_KEY);
    } catch {
      // The cloud session still works through its HttpOnly cookie.
    }
    const isolatedState = loadWorkspaceState(nextSession, isStandalonePWA);
    tripsRef.current = isolatedState.trips;
    setPendingSyncCount(readSyncQueueSync(nextWsKey).length);
    setFailedSyncOps(readFailedSyncOpsSync(nextWsKey));
    setAuthSession(nextSession);
    setState(isolatedState);
    setLoginModalOpen(false);
    setActiveTab("home");
    if (announce) toast.success(`Signed in as ${user.displayName}`);
  }, [isStandalonePWA]);

  // Restore the server session even when the installed app has lost its local
  // account metadata. Keep the cached workspace available while offline.
  React.useEffect(() => {
    const controller = new AbortController();
    let checking = false;
    let lastCheck = 0;
    const restore = async () => {
      if (checking || document.hidden || !navigator.onLine || Date.now() - lastCheck < 5000) return;
      if (new URLSearchParams(window.location.search).has("google") || readPendingGoogleSignIn()) return;
      const before = loadAuthSession();
      if (before?.mode === "local") return;
      try {
        if (localStorage.getItem(SIGNED_OUT_KEY)) return;
      } catch { /* The cookie remains authoritative. */ }
      checking = true;
      lastCheck = Date.now();
      const result = await cloudCheckSession(controller.signal);
      checking = false;
      if (controller.signal.aborted || activeWorkspaceKeyRef.current !== workspaceStorageKey(before, isStandalonePWA)) return;
      try {
        if (localStorage.getItem(SIGNED_OUT_KEY)) return;
      } catch { /* Ignore unavailable storage. */ }
      if (result.user) {
        if (!before || before.username !== result.user.username) activateAccount(result.user, false);
        else setSessionNeedsReauth(false);
      } else if (result.unauthorized && before?.mode === "account") {
        setSessionNeedsReauth(true);
      }
    };
    void restore();
    const onResume = () => void restore();
    window.addEventListener("focus", onResume);
    window.addEventListener("pageshow", onResume);
    window.addEventListener("online", onResume);
    document.addEventListener("visibilitychange", onResume);
    const interval = window.setInterval(onResume, 15 * 60_000);
    return () => {
      controller.abort();
      window.clearInterval(interval);
      window.removeEventListener("focus", onResume);
      window.removeEventListener("pageshow", onResume);
      window.removeEventListener("online", onResume);
      document.removeEventListener("visibilitychange", onResume);
    };
  }, [activateAccount, isStandalonePWA]);

  const loginWithPassword = React.useCallback(async (action: "signin" | "create", username: string, password: string) => {
    const result = await cloudPasswordAuth(action, username, password);
    if (!result.user) return result.error ?? "Could not sign in.";
    activateAccount(result.user);
  }, [activateAccount]);

  React.useEffect(() => {
    const url = new URL(window.location.href);
    const result = url.searchParams.get("google");
    let timer: number | undefined;
    let inFlight = false;
    let active = true;
    const controller = new AbortController();

    const clearMarker = () => {
      url.searchParams.delete("google");
      window.history.replaceState(window.history.state, "", url);
    };

    const tryClaim = async () => {
      if (inFlight || !active || document.hidden) return;
      const pending = readPendingGoogleSignIn();
      if (!pending) return;
      inFlight = true;
      const claim = await claimGoogleSignIn(pending);
      inFlight = false;
      if (!active || readPendingGoogleSignIn()?.state !== pending.state) return;
      if (claim && "failure" in claim) {
        clearPendingGoogleSignIn();
        const message = googleSignInFailure(claim.failure) ?? "Google sign-in failed. Try again.";
        if (claim.failure === "cancelled") toast(message);
        else toast.error(message);
      } else if (claim?.user) {
        clearPendingGoogleSignIn();
        activateAccount(claim.user);
      }
    };

    const scheduleClaim = () => {
      if (!active || timer !== undefined || !readPendingGoogleSignIn()) return;
      timer = window.setTimeout(async () => {
        timer = undefined;
        await tryClaim();
        scheduleClaim();
      }, 1800);
    };

    if (result === "ok") {
      void cloudReadSession(controller.signal).then((user) => {
        if (controller.signal.aborted) return;
        clearMarker();
        if (user) {
          clearPendingGoogleSignIn();
          activateAccount(user);
        } else {
          toast.error("Google returned successfully, but this browser could not start a session. Try again.");
          scheduleClaim();
        }
      });
    } else if (result === "handoff") {
      clearMarker();
      if (!readPendingGoogleSignIn()) toast("Google sign-in is ready. Return to the Trekko window where you started.");
    } else if (result) {
      clearMarker();
      clearPendingGoogleSignIn();
      const message = googleSignInFailure(result) ?? "Google sign-in failed. Try again.";
      if (result === "cancelled") toast(message);
      else toast.error(message);
    }

    if (result !== "ok") scheduleClaim();
    window.addEventListener(GOOGLE_SIGN_IN_STARTED, scheduleClaim);
    window.addEventListener("focus", scheduleClaim);
    document.addEventListener("visibilitychange", scheduleClaim);
    return () => {
      active = false;
      controller.abort();
      window.clearTimeout(timer);
      window.removeEventListener(GOOGLE_SIGN_IN_STARTED, scheduleClaim);
      window.removeEventListener("focus", scheduleClaim);
      document.removeEventListener("visibilitychange", scheduleClaim);
    };
  }, [activateAccount]);

  const continueLocalOffline = React.useCallback(() => {
    const nextSession: AuthSession = {
      username: "local",
      displayName: state.userName || "You",
      mode: "local",
    };
    const nextWsKey = workspaceStorageKey(nextSession, true);
    const nextReqId = requesterIdForSession(nextSession, true);
    activeWorkspaceKeyRef.current = nextWsKey;
    requesterIdentityRef.current = nextReqId;
    mutationEpochRef.current += 1;
    try {
      window.localStorage.setItem(AUTH_STORAGE_KEY, JSON.stringify(nextSession));
    } catch {
      // Ignore storage error
    }
    const localState = loadWorkspaceState(nextSession, true, state.userName || "You");
    tripsRef.current = localState.trips;
    setPendingSyncCount(readSyncQueueSync(nextWsKey).length);
    setFailedSyncOps(readFailedSyncOpsSync(nextWsKey));
    setAuthSession(nextSession);
    setState(localState);
    toast.success("Using local offline workspace");
  }, [state.userName]);

  const logoutToLanding = React.useCallback(() => {
    clearPendingGoogleSignIn();
    void cloudLogout();
    try {
      window.localStorage.setItem(SIGNED_OUT_KEY, "1");
      window.localStorage.removeItem(AUTH_STORAGE_KEY);
    } catch {
      // Ignore storage error
    }
    const nextWsKey = workspaceStorageKey(null, isStandalonePWA);
    const nextReqId = requesterIdForSession(null, isStandalonePWA);
    activeWorkspaceKeyRef.current = nextWsKey;
    requesterIdentityRef.current = nextReqId;
    mutationEpochRef.current += 1;
    lastCloudPollRef.current = 0;
    setSessionNeedsReauth(false);
    setPendingSyncCount(readSyncQueueSync(nextWsKey).length);
    setFailedSyncOps(readFailedSyncOpsSync(nextWsKey));
    tripsRef.current = [];
    setState((prev) => ({
      workspaceKey: nextWsKey,
      trips: [],
      activeTripId: null,
      currency: prev.currency,
      userName: "You",
    }));
    setAuthSession(null);
    setLastCloudSyncAt(null);
    setActiveTab("home");
  }, [isStandalonePWA]);

  const syncCloudTrips = React.useCallback(async () => {
    await pullCloudWorkspace({ silent: false, announceNewMembers: true });
  }, [pullCloudWorkspace]);

  const promptInstallPWA = React.useCallback(async () => {
    if (!installEvent) return;
    await installEvent.prompt();
    await installEvent.userChoice;
    setInstallEvent(null);
  }, [installEvent]);

  const value: TripContextValue = {
    trips: visibleTrips,
    activeTrip,
    activeTab,
    setActiveTab,
    setActiveTripId,
    currency: state.currency,
    setCurrency,
    userName: state.userName,
    setUserName,
    expenseModalOpen,
    setExpenseModalOpen,
    editingExpense,
    setEditingExpense,
    expenseDraftPreset,
    openAddExpense,
    settleModalOpen,
    setSettleModalOpen,
    settlePreset,
    openSettleUp,
    deleteGroupId,
    setDeleteGroupId,
    tripModalOpen,
    setTripModalOpen,
    joinModalOpen,
    setJoinModalOpen,
    loginModalOpen,
    setLoginModalOpen,
    pendingJoinCode,
    setPendingJoinCode,
    authSession,
    isAuthenticated,
    loginWithPassword,
    continueLocalOffline,
    logoutToLanding,
    isOnline,
    pendingSyncCount,
    isSyncingQueue,
    failedSyncOps,
    retrySyncOp,
    discardSyncOp,
    sessionNeedsReauth,
    addExpense,
    saveExpense,
    duplicateExpense,
    recordRefundExpense,
    deleteExpense,
    addExpenseComment,
    editExpenseComment,
    deleteExpenseComment,
    openExpenseDispute,
    resolveExpenseDispute,
    recordSettlement,
    confirmSettlement,
    rejectSettlement,
    cancelSettlement,
    reverseSettlement,
    sendPaymentReminder,
    setSimplifyDebtsPref,
    setCategoryBudget,
    saveSplitPreset,
    hydrateExpenseReceipt,
    hydrateSettlementProof,
    createCustomCategory,
    markMemberLeft,
    reactivateMember,
    toggleTripArchived,
    markNotificationsRead,
    addTrip,
    deleteTrip,
    joinTripByCode,
    regenerateJoinCode,
    renameTrip,
    updateTripNotes,
    updateTripCover,
    toggleStopDone,
    addStop,
    reorderStops,
    togglePackingTask,
    addPackingTask,
    markSettlementPaid,
    clearAllTrips,
    canInstallPWA: Boolean(installEvent),
    isStandalonePWA,
    promptInstallPWA,
    getRole,
    isOwner,
    cloudDbStatus,
    lastCloudSyncAt,
    syncCloudTrips,
  };

  return <TripContext.Provider value={value}>{children}</TripContext.Provider>;
}

export function useTrips(): TripContextValue {
  const ctx = React.useContext(TripContext);
  if (!ctx) {
    throw new Error("useTrips must be used inside TripProvider");
  }
  return ctx;
}
