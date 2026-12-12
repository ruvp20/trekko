import {
  cloudCreateTrip,
  cloudDeleteTrip,
  cloudSubmitExpenseAction,
  cloudSubmitSettlementAction,
  cloudUpdateTrip,
} from "@/lib/cloud-api";
import type { SettlementRecord, Trip, TripExpense } from "@/types/trip";

export type OutboxOpType =
  | "create_trip"
  | "update_trip"
  | "delete_trip"
  | "expense_action"
  | "settlement_action";

export interface ExpenseOutboxPayload {
  action: "create" | "update" | "delete" | "comment";
  expense?: TripExpense;
  expenseId?: string;
  expectedVersion?: number;
  commentText?: string;
}

export interface SettlementOutboxPayload {
  action: "record" | "confirm";
  settlement?: SettlementRecord;
  settlementId?: string;
}

export interface OutboxOperation {
  opId: string;
  type: OutboxOpType;
  tripId: string;
  payload?: Trip;
  expensePayload?: ExpenseOutboxPayload;
  settlementPayload?: SettlementOutboxPayload;
  createdAt: string;
}

export interface QueueFlushProgress {
  remaining: number;
  sent: number;
  lastSyncedTrip?: Trip;
}

const QUEUE_STORAGE_KEY = "trekko-sync-queue-v1";
const DB_NAME = "trekko-device-db";
const STORE_META = "meta";
const IDB_QUEUE_KEY = "sync-queue";

let activeFlush: Promise<{ sent: number; remaining: number }> | null = null;

async function idbWriteQueue(queue: OutboxOperation[]): Promise<void> {
  if (typeof indexedDB === "undefined") return;
  try {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => {
        const d = req.result;
        if (!d.objectStoreNames.contains("meta")) d.createObjectStore("meta");
        if (!d.objectStoreNames.contains("workspace")) d.createObjectStore("workspace");
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_META, "readwrite");
      tx.objectStore(STORE_META).put(queue, IDB_QUEUE_KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // Ignore IDB failure
  }
}

async function idbReadQueue(): Promise<OutboxOperation[] | null> {
  if (typeof indexedDB === "undefined") return null;
  try {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => {
        const d = req.result;
        if (!d.objectStoreNames.contains("meta")) d.createObjectStore("meta");
        if (!d.objectStoreNames.contains("workspace")) d.createObjectStore("workspace");
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    return await new Promise<OutboxOperation[] | null>((resolve, reject) => {
      const tx = db.transaction(STORE_META, "readonly");
      const req = tx.objectStore(STORE_META).get(IDB_QUEUE_KEY);
      req.onsuccess = () => resolve((req.result as OutboxOperation[] | undefined) ?? null);
      req.onerror = () => reject(req.error);
    });
  } catch {
    return null;
  }
}

export function readSyncQueueSync(): OutboxOperation[] {
  try {
    const raw = window.localStorage.getItem(QUEUE_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as OutboxOperation[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export async function loadSyncQueue(): Promise<OutboxOperation[]> {
  const fromLs = readSyncQueueSync();
  if (fromLs.length > 0) return fromLs;
  const fromIdb = await idbReadQueue();
  if (fromIdb && fromIdb.length > 0) {
    try {
      window.localStorage.setItem(QUEUE_STORAGE_KEY, JSON.stringify(fromIdb));
    } catch {
      // Ignore quota
    }
    return fromIdb;
  }
  return [];
}

function persistQueue(queue: OutboxOperation[]): void {
  try {
    window.localStorage.setItem(QUEUE_STORAGE_KEY, JSON.stringify(queue));
  } catch {
    // Ignore quota; IDB holds full copy including images
  }
  void idbWriteQueue(queue);
}

/**
 * Appends a mutation strictly in FIFO chronological order so offline changes
 * are replayed sequentially one-by-one once connectivity arrives.
 */
export function enqueueSyncOperation(
  type: OutboxOpType,
  tripId: string,
  payload?: Trip,
  extra?: {
    expensePayload?: ExpenseOutboxPayload;
    settlementPayload?: SettlementOutboxPayload;
  }
): OutboxOperation[] {
  const current = readSyncQueueSync();
  const nextOp: OutboxOperation = {
    opId: `op-${Date.now()}-${Math.floor(Math.random() * 10000)}`,
    type,
    tripId,
    payload: payload ? { ...payload } : undefined,
    expensePayload: extra?.expensePayload,
    settlementPayload: extra?.settlementPayload,
    createdAt: new Date().toISOString(),
  };
  const next = [...current, nextOp];
  persistQueue(next);
  return next;
}

export function clearSyncQueue(): void {
  persistQueue([]);
}

/**
 * Flushes pending offline mutations strictly one-by-one (FIFO).
 * Stops immediately if network fails or returns retriable server error so order is never violated.
 */
export function flushSyncQueue(
  onProgress?: (progress: QueueFlushProgress) => void
): Promise<{ sent: number; remaining: number }> {
  if (activeFlush) return activeFlush;

  activeFlush = (async () => {
    let sent = 0;
    const queue = await loadSyncQueue();

    if (typeof navigator !== "undefined" && !navigator.onLine) {
      return { sent: 0, remaining: queue.length };
    }

    while (queue.length > 0) {
      const head = queue[0];
      let result: { ok: boolean; retriable: boolean; trip?: Trip };

      if (head.type === "create_trip" && head.payload) {
        result = await cloudCreateTrip(head.payload);
      } else if (head.type === "update_trip" && head.payload) {
        result = await cloudUpdateTrip(head.payload);
      } else if (head.type === "delete_trip") {
        result = await cloudDeleteTrip(head.tripId);
      } else if (head.type === "expense_action" && head.expensePayload) {
        result = await cloudSubmitExpenseAction({
          tripId: head.tripId,
          ...head.expensePayload,
        });
      } else if (head.type === "settlement_action" && head.settlementPayload) {
        result = await cloudSubmitSettlementAction({
          tripId: head.tripId,
          ...head.settlementPayload,
        });
      } else {
        result = { ok: true, retriable: false };
      }

      if (!result.ok && result.retriable) {
        break;
      }

      queue.shift();
      persistQueue(queue);
      sent += 1;

      onProgress?.({
        remaining: queue.length,
        sent,
        lastSyncedTrip: result.trip,
      });
    }

    return { sent, remaining: queue.length };
  })().finally(() => {
    activeFlush = null;
  });

  return activeFlush;
}
