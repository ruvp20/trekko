import {
  cloudCreateTrip,
  cloudDeleteTrip,
  cloudSubmitExpenseAction,
  cloudSubmitNotificationAction,
  cloudSubmitSettlementAction,
  cloudUpdateTrip,
  readStoredAuthSession,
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
  notificationIds?: string[];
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
let pendingQueueFallback: OutboxOperation[] | null = null;
let queueBackup = Promise.resolve();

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

function matchesWorkspace(op: OutboxOperation, workspaceKey?: string | null): boolean {
  if (!workspaceKey) return true;
  const target = workspaceKey.toLowerCase();
  if (op.workspaceKey) {
    return op.workspaceKey.toLowerCase() === target;
  }
  const owner = op.payload?.ownerUsername?.trim().toLowerCase();
  if (owner) {
    return `trekko-state-v1:${owner}` === target;
  }
  return target.endsWith(":local");
}

function readLsList(storageKey: string): OutboxOperation[] {
  if (storageKey === QUEUE_STORAGE_KEY && pendingQueueFallback) return pendingQueueFallback;
  try {
    const raw = window.localStorage.getItem(storageKey);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as OutboxOperation[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function readSyncQueueSync(workspaceKey?: string | null): OutboxOperation[] {
  return readLsList(QUEUE_STORAGE_KEY).filter((op) => matchesWorkspace(op, workspaceKey));
}

export function readFailedSyncOpsSync(workspaceKey?: string | null): OutboxOperation[] {
  return readLsList(FAILED_QUEUE_STORAGE_KEY).filter((op) => matchesWorkspace(op, workspaceKey));
}

export async function loadSyncQueue(workspaceKey?: string | null): Promise<OutboxOperation[]> {
  const allFromLs = readLsList(QUEUE_STORAGE_KEY);
  let hasLocalSnapshot = false;
  try {
    hasLocalSnapshot = window.localStorage.getItem(QUEUE_STORAGE_KEY) !== null;
  } catch { /* Fall back to IndexedDB. */ }
  if (pendingQueueFallback || allFromLs.length > 0 || hasLocalSnapshot) {
    return allFromLs.filter((op) => matchesWorkspace(op, workspaceKey));
  }
  await queueBackup;
  const fromIdb = await idbReadKey(IDB_QUEUE_KEY);
  if (fromIdb && fromIdb.length > 0) {
    try {
      window.localStorage.setItem(QUEUE_STORAGE_KEY, JSON.stringify(fromIdb));
    } catch {
      pendingQueueFallback = fromIdb;
    }
    return fromIdb.filter((op) => matchesWorkspace(op, workspaceKey));
  }
  return [];
}

function persistQueue(queue: OutboxOperation[]): void {
  try {
    window.localStorage.setItem(QUEUE_STORAGE_KEY, JSON.stringify(queue));
    pendingQueueFallback = null;
  } catch {
    // A stale localStorage copy must not hide the newer IndexedDB backup.
    pendingQueueFallback = queue;
    try { window.localStorage.removeItem(QUEUE_STORAGE_KEY); } catch { /* Storage unavailable. */ }
  }
  queueBackup = queueBackup.then(() => idbWriteKey(IDB_QUEUE_KEY, queue));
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
  const next = [...readLsList(QUEUE_STORAGE_KEY), nextOp];
  persistQueue(next);
  return next.filter((op) => matchesWorkspace(op, extra?.workspaceKey));
}

export function retryFailedSyncOp(
  opId: string,
  workspaceKey?: string | null
): {
  queue: OutboxOperation[];
  failed: OutboxOperation[];
} {
  const allFailed = readLsList(FAILED_QUEUE_STORAGE_KEY);
  const target = allFailed.find((op) => op.opId === opId);
  if (!target) {
    return {
      queue: readSyncQueueSync(workspaceKey),
      failed: readFailedSyncOpsSync(workspaceKey),
    };
  }
  const nextFailedAll = allFailed.filter((op) => op.opId !== opId);
  persistFailedQueue(nextFailedAll);
  const retried: OutboxOperation = {
    ...target,
    status: "pending",
    lastError: undefined,
    retryCount: (target.retryCount ?? 0) + 1,
  };
  const nextQueueAll = [...readLsList(QUEUE_STORAGE_KEY), retried];
  persistQueue(nextQueueAll);
  return {
    queue: nextQueueAll.filter((op) => matchesWorkspace(op, workspaceKey)),
    failed: nextFailedAll.filter((op) => matchesWorkspace(op, workspaceKey)),
  };
}

export function discardFailedSyncOp(opId: string, workspaceKey?: string | null): OutboxOperation[] {
  const nextFailedAll = readLsList(FAILED_QUEUE_STORAGE_KEY).filter((op) => op.opId !== opId);
  persistFailedQueue(nextFailedAll);
  return nextFailedAll.filter((op) => matchesWorkspace(op, workspaceKey));
}

export function clearSyncQueue(workspaceKey?: string | null): void {
  if (!workspaceKey) {
    persistQueue([]);
    persistFailedQueue([]);
    return;
  }
  persistQueue(readLsList(QUEUE_STORAGE_KEY).filter((op) => !matchesWorkspace(op, workspaceKey)));
  persistFailedQueue(
    readLsList(FAILED_QUEUE_STORAGE_KEY).filter((op) => !matchesWorkspace(op, workspaceKey))
  );
}

/**
 * Flushes pending offline mutations strictly one-by-one (FIFO) for the active workspace.
 * Stops on transient network/5xx errors; preserves rejected/conflicting mutations
 * in a durable failed/conflict recovery queue rather than silently discarding them.
 */
export function flushSyncQueue(
  onProgress?: (progress: QueueFlushProgress) => void,
  workspaceKey?: string | null
): Promise<{ sent: number; remaining: number; failedCount: number }> {
  if (activeFlush) return activeFlush;

  const flush = async () => {
    let sent = 0;
    let queue = await loadSyncQueue(workspaceKey);
    let allFailed = readLsList(FAILED_QUEUE_STORAGE_KEY);

    if (typeof navigator !== "undefined" && !navigator.onLine) {
      return {
        sent: 0,
        remaining: queue.length,
        failedCount: allFailed.filter((op) => matchesWorkspace(op, workspaceKey)).length,
      };
    }

    while (queue.length > 0) {
      // The account can change while an earlier request is in flight.
      const session = readStoredAuthSession();
      if (workspaceKey && (session?.mode !== "account" ||
          `trekko-state-v1:${session.username?.toLowerCase()}` !== workspaceKey)) break;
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

      // Re-read the queue after the network request. Other edits may have been
      // enqueued while it was in flight, including edits in another tab.
      const latest = readLsList(QUEUE_STORAGE_KEY);
      persistQueue(latest.filter((op) => op.opId !== head.opId));
      queue = readSyncQueueSync(workspaceKey);

      if (!result.ok) {
        // Conflict (409), Forbidden (403), or validation failure -> move cleanly to recoverable failure list
        const recorded: OutboxOperation = {
          ...head,
          status: result.conflict ? "conflict" : "failed",
          lastError: result.error ?? (result.conflict ? "Modified by another member (conflict)" : "Rejected by server"),
        };
        allFailed = [recorded, ...readLsList(FAILED_QUEUE_STORAGE_KEY).filter((f) => f.opId !== recorded.opId)];
        persistFailedQueue(allFailed);
      } else {
        sent += 1;
      }

      onProgress?.({
        remaining: queue.length,
        sent,
        failedCount: allFailed.filter((op) => matchesWorkspace(op, workspaceKey)).length,
        lastSyncedTrip: result.trip,
      });
    }

    return {
      sent,
      remaining: queue.length,
      failedCount: allFailed.filter((op) => matchesWorkspace(op, workspaceKey)).length,
    };
  };
  const run = typeof navigator !== "undefined" && navigator.locks
    ? navigator.locks.request("trekko-sync-outbox", flush)
    : flush();
  activeFlush = run.finally(() => {
    activeFlush = null;
  });

  return activeFlush;
}
