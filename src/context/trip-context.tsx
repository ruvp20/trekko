import * as React from "react";
import {
  cloudCheckHealth,
  cloudCreateTrip,
  cloudDeleteTrip,
  cloudFetchTripsByIds,
  cloudJoinByCode,
  cloudUpdateTrip,
} from "@/lib/cloud-api";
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
import { getTodayISO, initialsOf } from "@/lib/trip-math";
import { toast } from "@/components/toast-stack";
import type {
  CurrencyCode,
  ItineraryStop,
  NavTab,
  PackingTask,
  Traveler,
  Trip,
  TripExpense,
} from "@/types/trip";

const STORAGE_KEY = "trekko-state-v1";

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
  tripModalOpen: boolean;
  setTripModalOpen: (open: boolean) => void;
  joinModalOpen: boolean;
  setJoinModalOpen: (open: boolean) => void;
  pendingJoinCode: string;
  setPendingJoinCode: (code: string) => void;
  addExpense: (input: AddExpenseInput) => void;
  deleteExpense: (expenseId: string) => void;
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
  const [tripModalOpen, setTripModalOpen] = React.useState(false);
  const [joinModalOpen, setJoinModalOpen] = React.useState(false);
  const [pendingJoinCode, setPendingJoinCode] = React.useState("");
  const [urlInviteTrip, setUrlInviteTrip] = React.useState<Trip | null>(null);
  const [installEvent, setInstallEvent] =
    React.useState<BeforeInstallPromptEvent | null>(null);
  const [isStandalonePWA, setIsStandalonePWA] = React.useState(false);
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
  tripsRef.current = state.trips;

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
  }, []);

  React.useEffect(() => {
    const standalone =
      window.matchMedia("(display-mode: standalone)").matches ||
      Boolean((navigator as { standalone?: boolean }).standalone);
    setIsStandalonePWA(standalone);

    const onBeforeInstall = (e: Event) => {
      e.preventDefault();
      setInstallEvent(e as BeforeInstallPromptEvent);
    };
    const onInstalled = () => {
      setInstallEvent(null);
      setIsStandalonePWA(true);
      toast.success("trekko installed to your device");
    };
    window.addEventListener("beforeinstallprompt", onBeforeInstall);
    window.addEventListener("appinstalled", onInstalled);

    // Check URL invite query (?join=123456&d=...)
    const invite = decodeInviteFromUrl(window.location.search);
    if (invite) {
      setPendingJoinCode(invite.code);
      if (invite.trip) {
        publishTripToDirectory(invite.trip);
        setUrlInviteTrip(invite.trip);
      }
      setJoinModalOpen(true);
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
      channelRef.current?.close();
    };
  }, []);

  const activeTrip = React.useMemo(
    () => state.trips.find((t) => t.id === state.activeTripId) ?? state.trips[0] ?? null,
    [state.trips, state.activeTripId]
  );

  const broadcastTrip = React.useCallback((trip: Trip, skipCloudPut = false) => {
    publishTripToDirectory(trip);
    if (!skipCloudPut) {
      void cloudUpdateTrip(trip);
    }
    try {
      channelRef.current?.postMessage({ type: "trip-updated", trip });
    } catch {
      // Ignore closed channel
    }
  }, []);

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

  const addExpense = React.useCallback(
    (input: AddExpenseInput) => {
      if (!activeTrip) return;
      const expense: TripExpense = {
        id: `exp-${Date.now()}`,
        title: input.title,
        amountINR: input.amountINR,
        category: input.category,
        subCategory: input.subCategory,
        paidById: input.paidById,
        splitType: input.splitType,
        splitWithIds: input.splitWithIds,
        customShares: input.customShares,
        dayNumber: input.dayNumber,
        dateLabel: "Just now",
      };
      mutateActiveTrip((trip) => ({
        ...trip,
        expenses: [expense, ...trip.expenses],
      }));
      toast.success(`Added “${input.title}” to ${activeTrip.name}`);
    },
    [activeTrip, mutateActiveTrip]
  );

  const deleteExpense = React.useCallback(
    (expenseId: string) => {
      let removed: TripExpense | undefined;
      mutateActiveTrip((trip) => {
        removed = trip.expenses.find((e) => e.id === expenseId);
        return {
          ...trip,
          expenses: trip.expenses.filter((e) => e.id !== expenseId),
        };
      });
      if (removed) {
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
    [mutateActiveTrip]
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
      const members: Traveler[] = [
        {
          id: `usr-self`,
          name: selfName,
          initials: initialsOf(selfName),
          isSelf: true,
        },
        ...(input.coTravelers ?? [])
          .map((n) => n.trim())
          .filter(Boolean)
          .map((name, idx) => ({
            id: `usr-${Date.now()}-${idx}`,
            name,
            initials: initialsOf(name),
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
        notes: "Add booking references, stay address, and local reminders here.",
        joinCode,
        members,
        days,
        expenses: [],
        packingTasks: [],
        settledTransfers: {},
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

      void cloudCreateTrip(newTrip).then((saved) => {
        if (!saved) return;
        setCloudDbStatus((prev) =>
          prev.available ? prev : { available: true, database: "trekko-db" }
        );
        if (saved.joinCode !== newTrip.joinCode) {
          removeTripFromDirectory(newTrip.joinCode);
          broadcastTrip(saved, true);
          setState((prev) => ({
            ...prev,
            trips: prev.trips.map((t) =>
              t.id === saved.id ? { ...t, joinCode: saved.joinCode } : t
            ),
          }));
        }
      });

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
    [broadcastTrip, state.trips, state.userName]
  );

  const deleteTrip = React.useCallback(
    (tripId: string) => {
      const target = state.trips.find((t) => t.id === tripId);
      if (!target) return;
      removeTripFromDirectory(target.joinCode);
      void cloudDeleteTrip(tripId);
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
            void cloudCreateTrip(target);
            setState((prev) => ({
              ...prev,
              trips: [target, ...prev.trips],
              activeTripId: target.id,
            }));
          },
        },
      });
    },
    [broadcastTrip, state.trips]
  );

  const joinTripByCode = React.useCallback(
    async (rawCode: string, memberName: string): Promise<boolean> => {
      const code = normalizeJoinCode(rawCode);
      if (code.length !== 6) return false;

      const cleanMember = memberName.trim() || state.userName || "Traveler";
      const cloudRes = await cloudJoinByCode(code, cleanMember);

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
      let alreadyMember = false;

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
          ? found.members
          : [
              ...found.members,
              {
                id: `usr-${Date.now()}`,
                name: cleanMember,
                initials: initialsOf(cleanMember),
                isSelf: found.members.length === 0,
              },
            ];

        joinedTrip = {
          ...found,
          members: updatedMembers,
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

      setActiveTab("home");
      toast.success(
        alreadyMember
          ? `Opened ${joinedTrip.name}`
          : `${cleanMember} joined ${joinedTrip.name}`
      );
      return true;
    },
    [broadcastTrip, state.trips, state.userName, urlInviteTrip]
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

  const markSettlementPaid = React.useCallback(
    (transferKey: string, settled = true) => {
      mutateActiveTrip((trip) => ({
        ...trip,
        settledTransfers: {
          ...trip.settledTransfers,
          [transferKey]: settled,
        },
      }));
      toast.success(settled ? "Settlement marked as paid" : "Settlement reopened");
    },
    [mutateActiveTrip]
  );

  const clearAllTrips = React.useCallback(() => {
    hydratedDeviceRef.current = true;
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
    const health = await cloudCheckHealth();
    if (!health?.ok) {
      setCloudDbStatus({ available: false, database: null });
      toast.error("Cloudflare D1 is unreachable right now");
      return;
    }
    setCloudDbStatus({ available: true, database: health.database });
    for (const trip of state.trips) {
      await cloudCreateTrip(trip);
    }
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
  }, [state.trips]);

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
    tripModalOpen,
    setTripModalOpen,
    joinModalOpen,
    setJoinModalOpen,
    pendingJoinCode,
    setPendingJoinCode,
    addExpense,
    deleteExpense,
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
