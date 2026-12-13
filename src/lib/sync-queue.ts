import {
  cloudCreateTrip,
  cloudDeleteTrip,
  cloudSubmitExpenseAction,
  cloudSubmitNotificationAction,
  cloudSubmitSettlementAction,
  cloudUpdateTrip,
  type CloudWriteResult,
} from "@/lib/cloud-api";
import type { SettlementRecord, Trip, TripExpense } from "@/types/trip";

export type OutboxOpType =
  | "create_trip"
  | "update_trip"
  | "delete_trip"
  | "expense_action"
  | "settlement_action"
  | "notification_action";

export interface ExpenseOutboxPayload {
  action:
    | "create"
    | "update"
    | "delete"
    | "comment"
    | "edit_comment"
    | "delete_comment"
    | "open_dispute"
    | "resolve_dispute";
  expense?: TripExpense;
  expenseId?: string;
  expectedVersion?: number;
  commentId?: string;
  commentText?: string;
  disputeId?: string;
  disputeReason?: string;
  resolutionNote?: string;
}

export interface SettlementOutboxPayload {
  action: "record" | "confirm" | "reject" | "cancel" | "reverse";
  settlement?: SettlementRecord;
  settlementId?: string;
  reason?: string;
}

export interface NotificationOutboxPayload {
  action: "mark_read" | "send_reminder";
  fromMemberId?: string;
  toMemberId?: string;
  amountMinor?: number;
}

export interface OutboxOperation {
  opId: string;
  workspaceKey?: string;
  type: OutboxOpType;
  tripId: string;
  label?: string;
  payload?: Trip;
  expensePayload?: ExpenseOutboxPayload;
  settlementPayload?: SettlementOutboxPayload;
  notificationPayload?: NotificationOutboxPayload;
  status?: "pending" | "syncing" | "conflict" | "failed";
  lastError?: string;
  retryCount?: number;
  createdAt: string;
}

export interface QueueFlushProgress {
  remaining: number;
  sent: number;
  failedCount: number;
  lastSyncedTrip?: Trip;
}

const QUEUE_STORAGE_KEY = "trekko-sync-queue-v1";
const FAILED_QUEUE_STORAGE_KEY = "trekko-sync-failed-v1";
const DB_NAME = "trekko-device-db";
const STORE_META = "meta";
const IDB_QUEUE_KEY = "sync-queue";
const IDB_FAILED_KEY = "sync-failed";

let activeFlush: Promise<{
  sent: number;
  remaining: number;
  failedCount: number;
}> | null = null;

async function idbWriteKey(idbKey: string, val: OutboxOperation[]): Promise<void> {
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
      tx.objectStore(STORE_META).put(val, idbKey);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // Ignore IDB failure
  }
}

async function idbReadKey(idbKey: string): Promise<OutboxOperation[] | null> {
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
      const req = tx.objectStore(STORE_META).get(idbKey);
      req.onsuccess = () => resolve((req.result as OutboxOperation[] | undefined) ?? null);
      req.onerror = () => reject(req.error);
    });
  } catch {
    return null;
  }
}

function readLsList(storageKey: string): OutboxOperation[] {
  try {
    const raw = window.localStorage.getItem(storageKey);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as OutboxOperation[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function readSyncQueueSync(): OutboxOperation[] {
  return readLsList(QUEUE_STORAGE_KEY);
}

export function readFailedSyncOpsSync(): OutboxOperation[] {
  return readLsList(FAILED_QUEUE_STORAGE_KEY);
}

export async function loadSyncQueue(): Promise<OutboxOperation[]> {
  const fromLs = readSyncQueueSync();
  if (fromLs.length > 0) return fromLs;
  const fromIdb = await idbReadKey(IDB_QUEUE_KEY);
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
  void idbWriteKey(IDB_QUEUE_KEY, queue);
}

function persistFailedQueue(failed: OutboxOperation[]): void {
  try {
    window.localStorage.setItem(FAILED_QUEUE_STORAGE_KEY, JSON.stringify(failed));
  } catch {
    // Ignore quota
  }
  void idbWriteKey(IDB_FAILED_KEY, failed);
}

export function enqueueSyncOperation(
  type: OutboxOpType,
  tripId: string,
  payload?: Trip,
  extra?: {
    workspaceKey?: string;
    label?: string;
    expensePayload?: ExpenseOutboxPayload;
    settlementPayload?: SettlementOutboxPayload;
    notificationPayload?: NotificationOutboxPayload;
  }
): OutboxOperation[] {
  const current = readSyncQueueSync();
  const nextOp: OutboxOperation = {
    opId: `op-${Date.now()}-${Math.floor(Math.random() * 10000)}`,
    workspaceKey: extra?.workspaceKey,
    type,
    tripId,
    label: extra?.label,
    payload: payload ? { ...payload } : undefined,
    expensePayload: extra?.expensePayload,
    settlementPayload: extra?.settlementPayload,
    notificationPayload: extra?.notificationPayload,
    status: "pending",
    retryCount: 0,
    createdAt: new Date().toISOString(),
  };
  const next = [...current, nextOp];
  persistQueue(next);
  return next;
}

export function retryFailedSyncOp(opId: string): {
  queue: OutboxOperation[];
  failed: OutboxOperation[];
} {
  const failed = readFailedSyncOpsSync();
  const target = failed.find((op) => op.opId === opId);
  if (!target) {
    return { queue: readSyncQueueSync(), failed };
  }
  const nextFailed = failed.filter((op) => op.opId !== opId);
  persistFailedQueue(nextFailed);
  const retried: OutboxOperation = {
    ...target,
    status: "pending",
    lastError: undefined,
    retryCount: (target.retryCount ?? 0) + 1,
  };
  const nextQueue = [...readSyncQueueSync(), retried];
  persistQueue(nextQueue);
  return { queue: nextQueue, failed: nextFailed };
}

export function discardFailedSyncOp(opId: string): OutboxOperation[] {
  const nextFailed = readFailedSyncOpsSync().filter((op) => op.opId !== opId);
  persistFailedQueue(nextFailed);
  return nextFailed;
}

export function clearSyncQueue(): void {
  persistQueue([]);
  persistFailedQueue([]);
}

/**
 * Flushes pending offline mutations strictly one-by-one (FIFO).
 * Stops on transient network/5xx errors; preserves rejected/conflicting mutations
 * in a durable failed/conflict recovery queue rather than silently discarding them.
 */
export function flushSyncQueue(
  onProgress?: (progress: QueueFlushProgress) => void
): Promise<{ sent: number; remaining: number; failedCount: number }> {
  if (activeFlush) return activeFlush;

  activeFlush = (async () => {
    let sent = 0;
    const queue = await loadSyncQueue();
    let failed = readFailedSyncOpsSync();

    if (typeof navigator !== "undefined" && !navigator.onLine) {
      return { sent: 0, remaining: queue.length, failedCount: failed.length };
    }

    while (queue.length > 0) {
      const head = queue[0];
      let result: CloudWriteResult;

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
      } else if (head.type === "notification_action" && head.notificationPayload) {
        result = await cloudSubmitNotificationAction({
          tripId: head.tripId,
          ...head.notificationPayload,
        });
      } else {
        result = { ok: true, retriable: false };
      }

      if (!result.ok && (result.retriable || result.unauthorized)) {
        // Keep in head of FIFO queue when offline/5xx or awaiting re-auth
        break;
      }

      queue.shift();
      persistQueue(queue);

      if (!result.ok) {
        // Conflict (409), Forbidden (403), or validation failure -> move cleanly to recoverable failure list
        const recorded: OutboxOperation = {
          ...head,
          status: result.conflict ? "conflict" : "failed",
          lastError: result.error ?? (result.conflict ? "Modified by another member (conflict)" : "Rejected by server"),
        };
        failed = [recorded, ...failed.filter((f) => f.opId !== recorded.opId)];
        persistFailedQueue(failed);
      } else {
        sent += 1;
      }

      onProgress?.({
        remaining: queue.length,
        sent,
        failedCount: failed.length,
        lastSyncedTrip: result.trip,
      });
    }

    return { sent, remaining: queue.length, failedCount: failed.length };
  })().finally(() => {
    activeFlush = null;
  });

  return activeFlush;
}
