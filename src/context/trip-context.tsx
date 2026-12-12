import * as React from "react";
import {
  cloudCheckHealth,
  cloudFetchTripsByIds,
  cloudJoinByCode,
  cloudLogin,
} from "@/lib/cloud-api";
import {
  clearSyncQueue,
  enqueueSyncOperation,
  flushSyncQueue,
  loadSyncQueue,
  readSyncQueueSync,
  type ExpenseOutboxPayload,
  type SettlementOutboxPayload,
} from "@/lib/sync-queue";
import {
  connectTrekkoFolder,
  disconnectTrekkoFolder,
  downloadWorkspaceJson,
  getLocalFolderInfo,
  loadWorkspaceFromDevice,
  parseWorkspaceFile,
  reconnectTrekkoFolder,
  syncWorkspaceToDevice,
  type DeviceWorkspaceSnapshot,
  type LocalFolderInfo,
} from "@/lib/device-storage";
import { resolvePlaceAsync, resolvePlaceSync } from "@/lib/geocoder";
import {
  SYNC_CHANNEL_NAME,
  decodeInviteFromUrl,
  findTripInDirectory,
  generateJoinCode,
  normalizeJoinCode,
  publishTripToDirectory,
  readSharedDirectory,
  removeTripFromDirectory,
} from "@/lib/join-code";
import {
  computeFinancialLedger,
  convertMinorUnits,
  fromMinorUnits,
  getDefaultExchangeRate,
  legacySplitTypeFromMethod,
  normalizeCategoryId,
  toMinorUnits,
} from "@/lib/expense-engine";
import { getTodayISO, initialsOf } from "@/lib/trip-math";
import { toast } from "@/components/toast-stack";
import type {
  CategoryIconKey,
  CurrencyCode,
  ExpenseActivityEntry,
  ExpenseCategoryMeta,
  ExpenseParticipantShare,
  ExpensePayer,
  ExpenseReceiptAttachment,
  ItemizedBillSpec,
  ItineraryStop,
  NavTab,
  PackingTask,
  SettlementPaymentMethod,
  SettlementRecord,
  SplitMethod,
  Traveler,
  Trip,
  TripExpense,
  TripNotification,
} from "@/types/trip";

const STORAGE_KEY = "trekko-state-v1";
const AUTH_STORAGE_KEY = "trekko-auth-v1";

export interface AuthSession {
  username: string;
  displayName: string;
  mode: "account" | "local";
}

function detectStandalonePWA(): boolean {
  if (typeof window === "undefined") return false;
  return (
    window.matchMedia("(display-mode: standalone)").matches ||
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

interface PersistedState {
  trips: Trip[];
  activeTripId: string | null;
  currency: CurrencyCode;
  userName: string;
}

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
}

function loadInitialState(): PersistedState {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<PersistedState>;
      const trips = Array.isArray(parsed.trips) ? parsed.trips : [];
      return {
        trips,
        activeTripId:
          parsed.activeTripId && trips.some((t) => t.id === parsed.activeTripId)
            ? parsed.activeTripId
            : trips[0]?.id ?? null,
        currency: parsed.currency ?? "INR",
        userName: parsed.userName?.trim() || "You",
      };
    }
  } catch {
    // Fallback to clean empty state
  }
  return {
    trips: [],
    activeTripId: null,
    currency: "INR",
    userName: "You",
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
  loginWithCredentials: (
    username: string,
    password: string
  ) => Promise<{ ok: boolean; error?: string }>;
  continueLocalOffline: () => void;
  logoutToLanding: () => void;
  isOnline: boolean;
  pendingSyncCount: number;
  isSyncingQueue: boolean;
  addExpense: (input: AddExpenseInput) => void;
  saveExpense: (input: SaveExpenseInput, existingExpense?: TripExpense | null) => void;
  deleteExpense: (expenseId: string) => void;
  addExpenseComment: (expenseId: string, text: string) => void;
  recordSettlement: (input: RecordSettlementInput) => void;
  confirmSettlement: (settlementId: string) => void;
  sendPaymentReminder: (fromMemberId: string, toMemberId: string, amountMinor: number) => void;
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
  addStop: (input: AddStopInput) => void;
  reorderStops: (dayNumber: number, nextStops: ItineraryStop[]) => void;
  togglePackingTask: (listId: PackingTask["listId"], taskId: string, done: boolean) => void;
  addPackingTask: (listId: PackingTask["listId"], label: string) => void;
  markSettlementPaid: (transferKey: string, settled?: boolean) => void;
  clearAllTrips: () => void;
  canInstallPWA: boolean;
  isStandalonePWA: boolean;
  promptInstallPWA: () => Promise<void>;
  localFolderInfo: LocalFolderInfo;
  connectLocalFolder: () => Promise<void>;
  reconnectLocalFolder: () => Promise<void>;
  disconnectLocalFolder: () => Promise<void>;
  exportBackupJson: () => void;
  importBackupJson: (file: File) => Promise<void>;
  cloudDbStatus: { available: boolean; database: string | null };
  syncCloudTrips: () => Promise<void>;
}

const TripContext = React.createContext<TripContextValue | null>(null);

export function TripProvider({ children }: { children: React.ReactNode }) {
  const [state, setState] = React.useState<PersistedState>(loadInitialState);
  const [activeTab, setActiveTab] = React.useState<NavTab>("home");
  const [expenseModalOpen, setExpenseModalOpen] = React.useState(false);
  const [editingExpense, setEditingExpense] = React.useState<TripExpense | null>(null);
  const [expenseDraftPreset, setExpenseDraftPreset] = React.useState<ExpenseDraftPreset | null>(null);
  const [settleModalOpen, setSettleModalOpen] = React.useState(false);
  const [settlePreset, setSettlePreset] = React.useState<SettlePreset | null>(null);
  const [tripModalOpen, setTripModalOpen] = React.useState(false);
  const [initialInvite] = React.useState(() =>
    typeof window !== "undefined" ? decodeInviteFromUrl(window.location.search) : null
  );
  const [joinModalOpen, setJoinModalOpen] = React.useState(() => Boolean(initialInvite));
  const [loginModalOpen, setLoginModalOpen] = React.useState(false);
  const [authSession, setAuthSession] = React.useState<AuthSession | null>(loadAuthSession);
  const [pendingJoinCode, setPendingJoinCode] = React.useState(
    () => initialInvite?.code ?? ""
  );
  const [urlInviteTrip] = React.useState<Trip | null>(
    () => initialInvite?.trip ?? null
  );
  const [installEvent, setInstallEvent] =
    React.useState<BeforeInstallPromptEvent | null>(null);
  const [isStandalonePWA, setIsStandalonePWA] = React.useState<boolean>(detectStandalonePWA);
  const [isOnline, setIsOnline] = React.useState<boolean>(
    typeof navigator !== "undefined" ? navigator.onLine : true
  );
  const [pendingSyncCount, setPendingSyncCount] = React.useState<number>(
    () => readSyncQueueSync().length
  );
  const [isSyncingQueue, setIsSyncingQueue] = React.useState(false);
  const [localFolderInfo, setLocalFolderInfo] = React.useState<LocalFolderInfo>({
    status: "disconnected",
    folderName: null,
    opfsActive: false,
    lastSyncedAt: null,
  });
  const [cloudDbStatus, setCloudDbStatus] = React.useState<{
    available: boolean;
    database: string | null;
  }>({
    available: import.meta.env.VITE_TREKKO_CLOUD_DB === "true",
    database: import.meta.env.VITE_TREKKO_CLOUD_DB === "true" ? "trekko-db" : null,
  });

  const channelRef = React.useRef<BroadcastChannel | null>(null);
  const hydratedDeviceRef = React.useRef(false);
  const resolvedGeoIdsRef = React.useRef(new Set<string>());
  const tripsRef = React.useRef(state.trips);
  React.useEffect(() => {
    tripsRef.current = state.trips;
  }, [state.trips]);

  const isAuthenticated = Boolean(authSession) || isStandalonePWA;

  const drainSyncQueue = React.useCallback(async (announce = false) => {
    const queue = await loadSyncQueue();
    setPendingSyncCount(queue.length);
    if (queue.length === 0) return;
    if (typeof navigator !== "undefined" && !navigator.onLine) return;

    setIsSyncingQueue(true);
    try {
      const res = await flushSyncQueue((progress) => {
        setPendingSyncCount(progress.remaining);
        if (progress.lastSyncedTrip) {
          const synced = progress.lastSyncedTrip;
          setCloudDbStatus((prev) =>
            prev.available ? prev : { available: true, database: "trekko-db" }
          );
          setState((prev) => ({
            ...prev,
            trips: prev.trips.map((t) => {
              if (t.id !== synced.id) return t;
              const localSelfId = t.members.find((m) => m.isSelf)?.id ?? null;
              return {
                ...synced,
                members: synced.members.map((m) => ({
                  ...m,
                  isSelf: localSelfId ? m.id === localSelfId : m.isSelf,
                })),
              };
            }),
          }));
        }
      });
      setPendingSyncCount(res.remaining);
      if (announce && res.sent > 0 && res.remaining === 0) {
        toast.success(
          `Online · Synced ${res.sent} offline change${res.sent === 1 ? "" : "s"} one by one`
        );
      }
    } finally {
      setIsSyncingQueue(false);
    }
  }, []);

  const toSnapshot = React.useCallback(
    (s: PersistedState): DeviceWorkspaceSnapshot => ({
      version: 1,
      app: "trekko",
      updatedAt: new Date().toISOString(),
      userName: s.userName,
      currency: s.currency,
      activeTripId: s.activeTripId,
      trips: s.trips,
    }),
    []
  );

  // Sync trips across localStorage, directory, IndexedDB, OPFS (/trekko), and connected OS trekko folder
  React.useEffect(() => {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
      state.trips.forEach(publishTripToDirectory);
    } catch {
      // Ignore storage quota errors (full images still persist in IndexedDB + OPFS + OS trekko folder)
    }

    if (!hydratedDeviceRef.current) return;
    const snap = toSnapshot(state);
    void syncWorkspaceToDevice(snap).then(async () => {
      const info = await getLocalFolderInfo();
      setLocalFolderInfo(info);
    });
  }, [state, toSnapshot]);

  // Hydrate from IndexedDB/OPFS/connected trekko folder if localStorage was empty, and check folder status
  React.useEffect(() => {
    let active = true;
    void (async () => {
      const deviceSnap = await loadWorkspaceFromDevice();
      if (!active) return;
      setState((prev) => {
        if (prev.trips.length === 0 && deviceSnap && deviceSnap.trips.length > 0) {
          return {
            trips: deviceSnap.trips,
            activeTripId: deviceSnap.activeTripId ?? deviceSnap.trips[0]?.id ?? null,
            currency: deviceSnap.currency ?? prev.currency,
            userName: deviceSnap.userName ?? prev.userName,
          };
        }
        return prev;
      });
      hydratedDeviceRef.current = true;
      const info = await getLocalFolderInfo();
      if (active) setLocalFolderInfo(info);

      const health = await cloudCheckHealth();
      if (active && health?.ok) {
        setCloudDbStatus({ available: true, database: health.database });
        await drainSyncQueue(false);
        const idsToSync = (
          deviceSnap?.trips?.length ? deviceSnap.trips : tripsRef.current
        ).map((t) => t.id);
        if (idsToSync.length > 0) {
          const remoteTrips = await cloudFetchTripsByIds(idsToSync);
          if (active && remoteTrips && remoteTrips.length > 0) {
            const byId = new Map(remoteTrips.map((t) => [t.id, t]));
            setState((prev) => ({
              ...prev,
              trips: prev.trips.map((localTrip) => {
                const remote = byId.get(localTrip.id);
                if (!remote) return localTrip;
                const localSelfId =
                  localTrip.members.find((m) => m.isSelf)?.id ?? null;
                return {
                  ...remote,
                  members: remote.members.map((m) => ({
                    ...m,
                    isSelf: localSelfId ? m.id === localSelfId : m.isSelf,
                  })),
                };
              }),
            }));
          }
        }
      } else if (active) {
        setCloudDbStatus({ available: false, database: null });
      }
    })();
    return () => {
      active = false;
    };
  }, [drainSyncQueue, urlInviteTrip]);

  React.useEffect(() => {
    const onBeforeInstall = (e: Event) => {
      e.preventDefault();
      setInstallEvent(e as BeforeInstallPromptEvent);
    };
    const onInstalled = () => {
      setInstallEvent(null);
      setIsStandalonePWA(true);
      toast.success("trekko installed · Local offline PWA mode enabled");
    };
    const handleOnline = () => {
      setIsOnline(true);
      void drainSyncQueue(true);
    };
    const handleOffline = () => {
      setIsOnline(false);
    };

    window.addEventListener("beforeinstallprompt", onBeforeInstall);
    window.addEventListener("appinstalled", onInstalled);
    window.addEventListener("online", handleOnline);
    window.addEventListener("offline", handleOffline);

    // Publish URL invite trip to local directory if present
    if (urlInviteTrip) {
      publishTripToDirectory(urlInviteTrip);
    }

    if ("BroadcastChannel" in window) {
      const ch = new BroadcastChannel(SYNC_CHANNEL_NAME);
      channelRef.current = ch;
      ch.onmessage = (evt) => {
        const msg = evt.data as { type?: string; trip?: Trip };
        if (msg?.type === "trip-updated" && msg.trip) {
          const updated = msg.trip;
          publishTripToDirectory(updated);
          setState((prev) => {
            if (!prev.trips.some((t) => t.id === updated.id)) return prev;
            return {
              ...prev,
              trips: prev.trips.map((t) =>
                t.id === updated.id ? { ...updated, members: updated.members } : t
              ),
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
  }, [drainSyncQueue, urlInviteTrip]);

  const activeTrip = React.useMemo(
    () => state.trips.find((t) => t.id === state.activeTripId) ?? state.trips[0] ?? null,
    [state.trips, state.activeTripId]
  );

  const broadcastTrip = React.useCallback(
    (trip: Trip, skipCloudSync = false) => {
      publishTripToDirectory(trip);
      if (!skipCloudSync) {
        const nextQueue = enqueueSyncOperation("update_trip", trip.id, trip);
        setPendingSyncCount(nextQueue.length);
        void drainSyncQueue(false);
      }
      try {
        channelRef.current?.postMessage({ type: "trip-updated", trip });
      } catch {
        // Ignore closed channel
      }
    },
    [drainSyncQueue]
  );

  const mutateActiveTrip = React.useCallback(
    (updater: (trip: Trip) => Trip) => {
      setState((prev) => {
        const targetId = prev.activeTripId ?? prev.trips[0]?.id;
        if (!targetId) return prev;
        let updatedTrip: Trip | null = null;
        const trips = prev.trips.map((t) => {
          if (t.id !== targetId) return t;
          updatedTrip = updater(t);
          return updatedTrip;
        });
        if (updatedTrip) broadcastTrip(updatedTrip);
        return { ...prev, trips };
      });
    },
    [broadcastTrip]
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
      opType: "expense_action" | "settlement_action",
      tripId: string,
      extra: {
        expensePayload?: ExpenseOutboxPayload;
        settlementPayload?: SettlementOutboxPayload;
      }
    ) => {
      const nextQueue = enqueueSyncOperation(opType, tripId, undefined, extra);
      setPendingSyncCount(nextQueue.length);
      void drainSyncQueue(false);
    },
    [drainSyncQueue]
  );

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
      if (!activeTrip) return;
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
        receipt: input.receipt,
        comments: existingExpense?.comments ?? [],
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
          : `Added “${savedExpense.title}” (${savedExpense.splitMethod})`,
        expenseId: savedExpense.id,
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
        createdAt: now,
      };

      let updatedTripRef: Trip | null = null;
      let triggeredBudgetWarning: string | null = null;

      setState((prev) => {
        const trips = prev.trips.map((trip) => {
          if (trip.id !== activeTrip.id) return trip;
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

          updatedTripRef = candidateTrip;
          return candidateTrip;
        });
        return { ...prev, trips };
      });

      if (updatedTripRef) {
        broadcastTrip(updatedTripRef, true);
        enqueueTransactionalMutation("expense_action", activeTrip.id, {
          expensePayload: {
            action: isEdit ? "update" : "create",
            expense: savedExpense,
            expectedVersion: existingExpense?.version,
          },
        });
      }

      if (triggeredBudgetWarning) {
        toast.warning(triggeredBudgetWarning);
      } else {
        toast.success(
          isEdit
            ? `Updated “${savedExpense.title}”`
            : `Added “${savedExpense.title}” to ${activeTrip.name}`
        );
      }
    },
    [activeTrip, broadcastTrip, enqueueTransactionalMutation, state.userName]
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
      let removed: TripExpense | undefined;
      let updatedTripRef: Trip | null = null;
      const now = new Date().toISOString();
      const selfMember = activeTrip.members.find((m) => m.isSelf) ?? activeTrip.members[0];

      setState((prev) => ({
        ...prev,
        trips: prev.trips.map((trip) => {
          if (trip.id !== activeTrip.id) return trip;
          removed = trip.expenses.find((e) => e.id === expenseId);
          if (!removed) return trip;
          const log: ExpenseActivityEntry = {
            id: `act-${Date.now()}`,
            action: "expense_deleted",
            actorId: selfMember?.id ?? "usr-self",
            actorName: selfMember?.name ?? "You",
            summary: `Deleted “${removed.title}”`,
            expenseId: removed.id,
            createdAt: now,
          };
          updatedTripRef = {
            ...trip,
            expenses: trip.expenses.filter((e) => e.id !== expenseId),
            activityLogs: [log, ...(trip.activityLogs ?? [])],
          };
          return updatedTripRef;
        }),
      }));

      if (removed && updatedTripRef) {
        broadcastTrip(updatedTripRef, true);
        enqueueTransactionalMutation("expense_action", activeTrip.id, {
          expensePayload: { action: "delete", expenseId },
        });
        const snapshot = removed;
        toast(`Removed “${snapshot.title}”`, {
          action: {
            label: "Undo",
            onClick: () => {
              mutateActiveTrip((trip) => ({
                ...trip,
                expenses: [snapshot, ...trip.expenses],
              }));
            },
          },
        });
      }
    },
    [activeTrip, broadcastTrip, enqueueTransactionalMutation, mutateActiveTrip]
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
      let nextTripRef: Trip | null = null;
      setState((prev) => ({
        ...prev,
        trips: prev.trips.map((trip) => {
          if (trip.id !== activeTrip.id) return trip;
          nextTripRef = {
            ...trip,
            expenses: trip.expenses.map((e) =>
              e.id === expenseId ? { ...e, comments: [...(e.comments ?? []), comment], updatedAt: now } : e
            ),
          };
          return nextTripRef;
        }),
      }));
      if (nextTripRef) {
        broadcastTrip(nextTripRef, true);
        enqueueTransactionalMutation("expense_action", activeTrip.id, {
          expensePayload: { action: "comment", expenseId, commentText: clean },
        });
        toast.success("Comment posted");
      }
    },
    [activeTrip, broadcastTrip, enqueueTransactionalMutation, state.userName]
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
        const iso = d.toISOString().slice(0, 10);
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

      const selfName = state.userName || "You";
      const nowISO = new Date().toISOString();
      const members: Traveler[] = [
        {
          id: `usr-self`,
          name: selfName,
          initials: initialsOf(selfName),
          username: authSession?.username,
          isSelf: true,
          status: "active",
          joinedAt: nowISO,
        },
        ...(input.coTravelers ?? [])
          .map((n) => n.trim())
          .filter(Boolean)
          .map((name, idx) => ({
            id: `usr-${Date.now()}-${idx}`,
            name,
            initials: initialsOf(name),
            status: "active" as const,
            joinedAt: nowISO,
          })),
      ];

      const existingCodes = new Set<string>([
        ...state.trips.map((t) => t.joinCode),
        ...Object.keys(readSharedDirectory()),
      ]);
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

      hydratedDeviceRef.current = true;
      broadcastTrip(newTrip, true);
      setState((prev) => ({
        ...prev,
        trips: [newTrip, ...prev.trips],
        activeTripId: newTrip.id,
      }));
      setActiveTab("home");
      toast.success(`Trip created · Invite code ${joinCode}`);

      const nextQueue = enqueueSyncOperation("create_trip", newTrip.id, newTrip);
      setPendingSyncCount(nextQueue.length);
      void drainSyncQueue(false);

      // Runtime geocoding refine if exact coordinates weren't supplied
      if (!input.destCoords && syncDest?.precision !== "exact") {
        void resolvePlaceAsync(input.destination).then((resolved) => {
          if (!resolved) return;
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
          if (!resolved) return;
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
    [authSession?.username, broadcastTrip, drainSyncQueue, state.currency, state.trips, state.userName]
  );

  const deleteTrip = React.useCallback(
    (tripId: string) => {
      const target = state.trips.find((t) => t.id === tripId);
      if (!target) return;
      removeTripFromDirectory(target.joinCode);
      const nextQueue = enqueueSyncOperation("delete_trip", tripId);
      setPendingSyncCount(nextQueue.length);
      void drainSyncQueue(false);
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
            broadcastTrip(target, true);
            const undoQ = enqueueSyncOperation("create_trip", target.id, target);
            setPendingSyncCount(undoQ.length);
            void drainSyncQueue(false);
            setState((prev) => ({
              ...prev,
              trips: [target, ...prev.trips],
              activeTripId: target.id,
            }));
          },
        },
      });
    },
    [broadcastTrip, drainSyncQueue, state.trips]
  );

  const joinTripByCode = React.useCallback(
    async (rawCode: string, memberName: string): Promise<boolean> => {
      const code = normalizeJoinCode(rawCode);
      if (code.length !== 6) return false;

      const cleanMember = memberName.trim() || state.userName || "Traveler";
      const cloudRes = await cloudJoinByCode(code, cleanMember, authSession?.username);

      if (cloudRes.status === "not_found") {
        // Double check local state / URL payload in case trip was created while offline
        const offlineOnly =
          state.trips.find((t) => t.joinCode === code) ??
          (urlInviteTrip?.joinCode === code ? urlInviteTrip : null);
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
        joinedTrip = {
          ...cloudRes.trip,
          members: cloudRes.trip.members.map((m) => ({
            ...m,
            isSelf: m.name.toLowerCase() === cleanMember.toLowerCase(),
          })),
        };
        broadcastTrip(joinedTrip, true);
      } else {
        const localMatch = state.trips.find((t) => t.joinCode === code);
        const dirMatch = findTripInDirectory(code);
        const urlMatch = urlInviteTrip?.joinCode === code ? urlInviteTrip : null;
        const found = localMatch ?? dirMatch ?? urlMatch;

        if (!found) {
          return false;
        }

        const existingMember = found.members.find(
          (m) => m.name.toLowerCase() === cleanMember.toLowerCase()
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
                username: authSession?.username,
                isSelf: found.members.length === 0,
                status: "active",
                joinedAt: new Date().toISOString(),
              },
            ];

        joinedTrip = {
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
        };
        broadcastTrip(joinedTrip);
      }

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
          username: cleanMember.toLowerCase() || "traveler",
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
    [authSession, broadcastTrip, isStandalonePWA, state.trips, state.userName, urlInviteTrip]
  );

  const regenerateJoinCode = React.useCallback(
    (tripId: string): string => {
      const target = state.trips.find((t) => t.id === tripId);
      const existing = new Set<string>([
        ...state.trips.map((t) => t.joinCode),
        ...Object.keys(readSharedDirectory()),
      ]);
      const nextCode = generateJoinCode(existing);
      if (target) {
        removeTripFromDirectory(target.joinCode);
      }
      setState((prev) => ({
        ...prev,
        trips: prev.trips.map((t) => {
          if (t.id !== tripId) return t;
          const updated = { ...t, joinCode: nextCode };
          broadcastTrip(updated);
          return updated;
        }),
      }));
      toast.success(`New 6-digit code: ${nextCode}`);
      return nextCode;
    },
    [broadcastTrip, state.trips]
  );

  const renameTrip = React.useCallback(
    (tripId: string, name: string) => {
      setState((prev) => ({
        ...prev,
        trips: prev.trips.map((t) => {
          if (t.id !== tripId) return t;
          const updated = { ...t, name };
          broadcastTrip(updated);
          return updated;
        }),
      }));
      toast.success("Trip title updated");
    },
    [broadcastTrip]
  );

  const updateTripNotes = React.useCallback(
    (tripId: string, notes: string) => {
      setState((prev) => ({
        ...prev,
        trips: prev.trips.map((t) => {
          if (t.id !== tripId) return t;
          const updated = { ...t, notes };
          broadcastTrip(updated);
          return updated;
        }),
      }));
      toast.success("Trip notes saved");
    },
    [broadcastTrip]
  );

  const updateTripCover = React.useCallback(
    (tripId: string, heroImage: string | undefined) => {
      hydratedDeviceRef.current = true;
      setState((prev) => ({
        ...prev,
        trips: prev.trips.map((t) => {
          if (t.id !== tripId) return t;
          const updated = { ...t, heroImage };
          broadcastTrip(updated);
          return updated;
        }),
      }));
      toast.success(heroImage ? "Cover photo updated" : "Cover photo removed");
    },
    [broadcastTrip]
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
    (input: AddStopInput) => {
      const stop: ItineraryStop = {
        id: `stop-${Date.now()}`,
        time: input.time,
        title: input.title,
        location: input.location,
        kind: input.kind,
        energy: input.kind === "explore" ? 82 : input.kind === "food" ? 60 : 40,
        durationHrs: input.durationHrs,
        estimatedINR: input.estimatedINR,
        done: false,
      };
      mutateActiveTrip((trip) => ({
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
      toast.success(`Added “${input.title}” to Day ${input.dayNumber}`);
    },
    [mutateActiveTrip]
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
        status: input.confirmImmediately ? "confirmed" : "pending_confirmation",
        confirmedById: input.confirmImmediately ? actorId : undefined,
        confirmedAt: input.confirmImmediately ? now : undefined,
        reimbursementExpenseId: input.reimbursementExpenseId,
        idempotencyKey: input.idempotencyKey,
        createdById: actorId,
      };

      const log: ExpenseActivityEntry = {
        id: `act-${Date.now()}`,
        action: input.confirmImmediately ? "settlement_confirmed" : "settlement_recorded",
        actorId,
        actorName,
        summary: `${fromName} ${input.confirmImmediately ? "settled" : "logged pending repayment to"} ${toName}`,
        settlementId: settlement.id,
        createdAt: now,
      };

      const notif: TripNotification = {
        id: `notif-${Date.now()}`,
        kind: input.confirmImmediately ? "settlement_recorded" : "settlement_confirmation_needed",
        title: input.confirmImmediately
          ? `Payment settled: ${fromName} → ${toName}`
          : `Confirm repayment from ${fromName}`,
        body: `${fromName} submitted ${input.method.toUpperCase()} repayment to ${toName}.`,
        recipientIds: [input.toMemberId],
        relatedId: settlement.id,
        read: false,
        createdAt: now,
      };

      let nextTripRef: Trip | null = null;
      setState((prev) => ({
        ...prev,
        trips: prev.trips.map((trip) => {
          if (trip.id !== activeTrip.id) return trip;
          const dup = (trip.settlements ?? []).some(
            (s) => s.idempotencyKey === input.idempotencyKey
          );
          if (dup) {
            nextTripRef = trip;
            return trip;
          }
          nextTripRef = {
            ...trip,
            settlements: [settlement, ...(trip.settlements ?? [])],
            activityLogs: [log, ...(trip.activityLogs ?? [])],
            notifications: [notif, ...(trip.notifications ?? [])],
          };
          return nextTripRef;
        }),
      }));

      if (nextTripRef) {
        broadcastTrip(nextTripRef, true);
        enqueueTransactionalMutation("settlement_action", activeTrip.id, {
          settlementPayload: { action: "record", settlement },
        });
        toast.success(
          input.confirmImmediately
            ? `Settlement confirmed (${fromName} → ${toName})`
            : `Repayment logged — awaiting confirmation`
        );
      }
    },
    [activeTrip, broadcastTrip, enqueueTransactionalMutation, state.userName]
  );

  const confirmSettlement = React.useCallback(
    (settlementId: string) => {
      if (!activeTrip) return;
      const now = new Date().toISOString();
      const selfMember = activeTrip.members.find((m) => m.isSelf) ?? activeTrip.members[0];
      const actorId = selfMember?.id ?? "usr-self";
      const actorName = selfMember?.name ?? state.userName ?? "You";

      let nextTripRef: Trip | null = null;
      setState((prev) => ({
        ...prev,
        trips: prev.trips.map((trip) => {
          if (trip.id !== activeTrip.id) return trip;
          const target = (trip.settlements ?? []).find((s) => s.id === settlementId);
          if (!target || target.status === "confirmed") return trip;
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
          nextTripRef = {
            ...trip,
            settlements: (trip.settlements ?? []).map((s) =>
              s.id === settlementId
                ? { ...s, status: "confirmed", confirmedById: actorId, confirmedAt: now }
                : s
            ),
            activityLogs: [log, ...(trip.activityLogs ?? [])],
          };
          return nextTripRef;
        }),
      }));

      if (nextTripRef) {
        broadcastTrip(nextTripRef, true);
        enqueueTransactionalMutation("settlement_action", activeTrip.id, {
          settlementPayload: { action: "confirm", settlementId },
        });
        toast.success("Settlement confirmed & balances updated");
      }
    },
    [activeTrip, broadcastTrip, enqueueTransactionalMutation, state.userName]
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
      const notif: TripNotification = {
        id: `notif-rem-${nowMs}`,
        kind: "payment_reminder",
        title: `Friendly payment reminder`,
        body: `Reminder sent to ${fromName} for ${(amountMinor / 100).toFixed(2)} ${activeTrip.baseCurrency ?? "INR"} owed to ${toName}.`,
        recipientIds: [fromMemberId],
        reminderKey: key,
        read: false,
        createdAt: new Date(nowMs).toISOString(),
      };
      mutateActiveTrip((trip) => ({
        ...trip,
        reminderLastSent: { ...(trip.reminderLastSent ?? {}), [key]: new Date(nowMs).toISOString() },
        notifications: [notif, ...(trip.notifications ?? [])],
      }));
      toast.success(`Reminder logged for ${fromName}`);
    },
    [activeTrip, mutateActiveTrip]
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
      toast(`${target.name} marked left · Past expenses & balances preserved`);
    },
    [activeTrip, mutateActiveTrip]
  );

  const reactivateMember = React.useCallback(
    (memberId: string) => {
      if (!activeTrip) return;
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
    [activeTrip, mutateActiveTrip]
  );

  const toggleTripArchived = React.useCallback(
    (tripId: string, archived: boolean) => {
      const target = state.trips.find((t) => t.id === tripId);
      if (!target) return;
      const now = new Date().toISOString();
      const selfMember = target.members.find((m) => m.isSelf) ?? target.members[0];
      const updated: Trip = {
        ...target,
        archived,
        status: archived ? "completed" : "upcoming",
        activityLogs: [
          {
            id: `act-${Date.now()}`,
            action: "trip_archived",
            actorId: selfMember?.id ?? "usr-self",
            actorName: selfMember?.name ?? "You",
            summary: archived ? `Completed & archived ${target.name}` : `Reopened ${target.name}`,
            createdAt: now,
          },
          ...(target.activityLogs ?? []),
        ],
      };
      broadcastTrip(updated);
      setState((prev) => ({
        ...prev,
        trips: prev.trips.map((t) => (t.id === tripId ? updated : t)),
      }));
      toast.success(archived ? `${target.name} archived` : `${target.name} reopened`);
    },
    [broadcastTrip, state.trips]
  );

  const markNotificationsRead = React.useCallback(() => {
    if (!activeTrip) return;
    mutateActiveTrip((trip) => ({
      ...trip,
      notifications: (trip.notifications ?? []).map((n) => ({ ...n, read: true })),
    }));
  }, [activeTrip, mutateActiveTrip]);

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
    hydratedDeviceRef.current = true;
    clearSyncQueue();
    setPendingSyncCount(0);
    window.localStorage.removeItem(STORAGE_KEY);
    window.localStorage.removeItem("trekko-shared-trips-v1");
    const emptyState: PersistedState = {
      trips: [],
      activeTripId: null,
      currency: state.currency,
      userName: state.userName,
    };
    setState(emptyState);
    void syncWorkspaceToDevice(toSnapshot(emptyState)).then(async () => {
      setLocalFolderInfo(await getLocalFolderInfo());
    });
    setActiveTab("home");
    toast.success("All trip data cleared");
  }, [state.currency, state.userName, toSnapshot]);

  const loginWithCredentials = React.useCallback(
    async (
      username: string,
      password: string
    ): Promise<{ ok: boolean; error?: string }> => {
      const res = await cloudLogin(username, password);
      if (!res.ok || !res.user) {
        return { ok: false, error: res.error ?? "Unable to log in." };
      }
      const nextSession: AuthSession = {
        username: res.user.username,
        displayName: res.user.displayName,
        mode: "account",
      };
      try {
        window.localStorage.setItem(AUTH_STORAGE_KEY, JSON.stringify(nextSession));
      } catch {
        // Ignore storage error
      }
      setAuthSession(nextSession);
      setUserName(res.user.displayName);
      setLoginModalOpen(false);
      toast.success(
        res.isNew
          ? `Welcome to trekko, ${res.user.displayName}`
          : `Signed in as ${res.user.displayName}`
      );
      void drainSyncQueue(false);
      return { ok: true };
    },
    [drainSyncQueue, setUserName]
  );

  const continueLocalOffline = React.useCallback(() => {
    const nextSession: AuthSession = {
      username: "local",
      displayName: state.userName || "You",
      mode: "local",
    };
    try {
      window.localStorage.setItem(AUTH_STORAGE_KEY, JSON.stringify(nextSession));
    } catch {
      // Ignore storage error
    }
    setAuthSession(nextSession);
    toast.success("Using local offline workspace");
  }, [state.userName]);

  const logoutToLanding = React.useCallback(() => {
    try {
      window.localStorage.removeItem(AUTH_STORAGE_KEY);
    } catch {
      // Ignore storage error
    }
    setAuthSession(null);
    setActiveTab("home");
  }, []);

  const connectLocalFolder = React.useCallback(async () => {
    try {
      const snap = toSnapshot(state);
      const { info, restoredWorkspace } = await connectTrekkoFolder(snap);
      setLocalFolderInfo(info);
      hydratedDeviceRef.current = true;
      if (restoredWorkspace && restoredWorkspace.trips.length > 0) {
        setState({
          trips: restoredWorkspace.trips,
          activeTripId:
            restoredWorkspace.activeTripId ?? restoredWorkspace.trips[0]?.id ?? null,
          currency: restoredWorkspace.currency ?? state.currency,
          userName: restoredWorkspace.userName ?? state.userName,
        });
        toast.success(
          `Restored ${restoredWorkspace.trips.length} trip(s) from trekko folder`
        );
      } else {
        toast.success(`Connected local folder "${info.folderName ?? "trekko"}"`);
      }
    } catch (err) {
      if ((err as Error)?.name === "AbortError") return;
      toast.error(err instanceof Error ? err.message : "Could not connect local folder");
    }
  }, [state, toSnapshot]);

  const reconnectLocalFolder = React.useCallback(async () => {
    try {
      const { info, restoredWorkspace } = await reconnectTrekkoFolder();
      setLocalFolderInfo(info);
      hydratedDeviceRef.current = true;
      if (restoredWorkspace && restoredWorkspace.trips.length > 0 && state.trips.length === 0) {
        setState({
          trips: restoredWorkspace.trips,
          activeTripId:
            restoredWorkspace.activeTripId ?? restoredWorkspace.trips[0]?.id ?? null,
          currency: restoredWorkspace.currency ?? state.currency,
          userName: restoredWorkspace.userName ?? state.userName,
        });
      }
      if (info.status === "connected") {
        await syncWorkspaceToDevice(toSnapshot(state));
        setLocalFolderInfo(await getLocalFolderInfo());
        toast.success(`Synced with local "${info.folderName ?? "trekko"}" folder`);
      }
    } catch {
      toast.error("Folder permission was declined");
    }
  }, [state, toSnapshot]);

  const disconnectLocalFolder = React.useCallback(async () => {
    const info = await disconnectTrekkoFolder();
    setLocalFolderInfo(info);
    toast("Disconnected local folder sync");
  }, []);

  const exportBackupJson = React.useCallback(() => {
    downloadWorkspaceJson(toSnapshot(state));
    toast.success("Downloaded trekko-workspace.json");
  }, [state, toSnapshot]);

  const importBackupJson = React.useCallback(async (file: File) => {
    try {
      const imported = await parseWorkspaceFile(file);
      hydratedDeviceRef.current = true;
      setState({
        trips: imported.trips,
        activeTripId: imported.activeTripId ?? imported.trips[0]?.id ?? null,
        currency: imported.currency,
        userName: imported.userName,
      });
      toast.success(`Imported ${imported.trips.length} trip(s) from backup`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Invalid backup file");
    }
  }, []);

  const syncCloudTrips = React.useCallback(async () => {
    if (typeof navigator !== "undefined" && !navigator.onLine) {
      toast.error("You are offline — changes remain queued locally");
      return;
    }
    const health = await cloudCheckHealth();
    if (!health?.ok) {
      setCloudDbStatus({ available: false, database: null });
      toast.error("Cloudflare D1 is unreachable right now");
      return;
    }
    setCloudDbStatus({ available: true, database: health.database });
    await drainSyncQueue(false);
    const remote = await cloudFetchTripsByIds(state.trips.map((t) => t.id));
    if (remote) {
      const byId = new Map(remote.map((t) => [t.id, t]));
      setState((prev) => ({
        ...prev,
        trips: prev.trips.map((localTrip) => {
          const hit = byId.get(localTrip.id);
          if (!hit) return localTrip;
          const localSelfId = localTrip.members.find((m) => m.isSelf)?.id ?? null;
          return {
            ...hit,
            members: hit.members.map((m) => ({
              ...m,
              isSelf: localSelfId ? m.id === localSelfId : m.isSelf,
            })),
          };
        }),
      }));
    }
    toast.success(`Synced with Cloudflare D1 (${health.database})`);
  }, [drainSyncQueue, state.trips]);

  const promptInstallPWA = React.useCallback(async () => {
    if (!installEvent) return;
    await installEvent.prompt();
    await installEvent.userChoice;
    setInstallEvent(null);
  }, [installEvent]);

  const value: TripContextValue = {
    trips: state.trips,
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
    loginWithCredentials,
    continueLocalOffline,
    logoutToLanding,
    isOnline,
    pendingSyncCount,
    isSyncingQueue,
    addExpense,
    saveExpense,
    deleteExpense,
    addExpenseComment,
    recordSettlement,
    confirmSettlement,
    sendPaymentReminder,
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
    localFolderInfo,
    connectLocalFolder,
    reconnectLocalFolder,
    disconnectLocalFolder,
    exportBackupJson,
    importBackupJson,
    cloudDbStatus,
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
