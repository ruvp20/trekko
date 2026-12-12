import { dataUrlToBlob } from "@/lib/image-utils";
import type { CurrencyCode, Trip } from "@/types/trip";

export interface DeviceWorkspaceSnapshot {
  version: 1;
  app: "trekko";
  updatedAt: string;
  userName: string;
  currency: CurrencyCode;
  activeTripId: string | null;
  trips: Trip[];
}

export type LocalFolderStatus =
  | "unsupported"
  | "disconnected"
  | "needs-permission"
  | "connected";

export interface LocalFolderInfo {
  status: LocalFolderStatus;
  folderName: string | null;
  opfsActive: boolean;
  lastSyncedAt: string | null;
}

interface PermissionDescriptorLike {
  mode?: "read" | "readwrite";
}

interface FSHandleWithPerm extends FileSystemDirectoryHandle {
  queryPermission?: (desc?: PermissionDescriptorLike) => Promise<PermissionState>;
  requestPermission?: (desc?: PermissionDescriptorLike) => Promise<PermissionState>;
}

interface PickerWindow extends Window {
  showDirectoryPicker?: (options?: {
    id?: string;
    mode?: "read" | "readwrite";
    startIn?: "desktop" | "documents" | "downloads" | "pictures";
  }) => Promise<FileSystemDirectoryHandle>;
}

const DB_NAME = "trekko-device-db";
const DB_VERSION = 1;
const STORE_META = "meta";
const STORE_WORKSPACE = "workspace";
const HANDLE_KEY = "trekko-folder";
const WORKSPACE_KEY = "current";
const WORKSPACE_FILENAME = "trekko-workspace.json";

let syncChain: Promise<void> = Promise.resolve();

function openDeviceDB(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") {
      reject(new Error("IndexedDB unavailable"));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_META)) db.createObjectStore(STORE_META);
      if (!db.objectStoreNames.contains(STORE_WORKSPACE)) db.createObjectStore(STORE_WORKSPACE);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error("Failed to open IndexedDB"));
  });
}

async function idbGet<T>(storeName: string, key: string): Promise<T | null> {
  try {
    const db = await openDeviceDB();
    return await new Promise<T | null>((resolve, reject) => {
      const tx = db.transaction(storeName, "readonly");
      const req = tx.objectStore(storeName).get(key);
      req.onsuccess = () => resolve((req.result as T | undefined) ?? null);
      req.onerror = () => reject(req.error);
    });
  } catch {
    return null;
  }
}

async function idbPut(storeName: string, key: string, value: unknown): Promise<void> {
  try {
    const db = await openDeviceDB();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(storeName, "readwrite");
      tx.objectStore(storeName).put(value, key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // Ignore IDB failure
  }
}

async function idbDelete(storeName: string, key: string): Promise<void> {
  try {
    const db = await openDeviceDB();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(storeName, "readwrite");
      tx.objectStore(storeName).delete(key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // Ignore IDB failure
  }
}

export function isDirectoryPickerSupported(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof (window as PickerWindow).showDirectoryPicker === "function"
  );
}

export function isOpfsSupported(): boolean {
  return (
    typeof navigator !== "undefined" &&
    typeof navigator.storage?.getDirectory === "function"
  );
}

async function getOpfsTrekkoDir(): Promise<FileSystemDirectoryHandle | null> {
  if (!isOpfsSupported()) return null;
  try {
    const root = await navigator.storage.getDirectory();
    return await root.getDirectoryHandle("trekko", { create: true });
  } catch {
    return null;
  }
}

async function writeTextFile(
  dir: FileSystemDirectoryHandle,
  name: string,
  contents: string
): Promise<void> {
  const fileHandle = await dir.getFileHandle(name, { create: true });
  const writable = await fileHandle.createWritable();
  await writable.write(contents);
  await writable.close();
}

async function writeBlobFile(
  dir: FileSystemDirectoryHandle,
  name: string,
  blob: Blob
): Promise<void> {
  const fileHandle = await dir.getFileHandle(name, { create: true });
  const writable = await fileHandle.createWritable();
  await writable.write(blob);
  await writable.close();
}

async function readJsonFromDir<T>(
  dir: FileSystemDirectoryHandle,
  name: string
): Promise<T | null> {
  try {
    const fileHandle = await dir.getFileHandle(name);
    const file = await fileHandle.getFile();
    const text = await file.text();
    return JSON.parse(text) as T;
  } catch {
    return null;
  }
}

async function pruneStaleFiles(
  dir: FileSystemDirectoryHandle,
  keepNames: Set<string>
): Promise<void> {
  if (typeof dir.entries !== "function") return;
  try {
    for await (const [entryName] of dir.entries()) {
      if (!keepNames.has(entryName)) {
        await dir.removeEntry(entryName);
      }
    }
  } catch {
    // Ignore removal error if platform doesn't support entries()
  }
}

async function writeWorkspaceToDirectory(
  trekkoDir: FileSystemDirectoryHandle,
  snapshot: DeviceWorkspaceSnapshot
): Promise<void> {
  await writeTextFile(trekkoDir, WORKSPACE_FILENAME, JSON.stringify(snapshot, null, 2));

  const tripsDir = (await trekkoDir.getDirectoryHandle("trips", {
    create: true,
  })) as FSHandleWithPerm;
  const coversDir = (await trekkoDir.getDirectoryHandle("covers", {
    create: true,
  })) as FSHandleWithPerm;

  const keepTripFiles = new Set<string>();
  const keepCoverFiles = new Set<string>();

  for (const trip of snapshot.trips) {
    const tripFilename = `${trip.id}.json`;
    keepTripFiles.add(tripFilename);
    await writeTextFile(tripsDir, tripFilename, JSON.stringify(trip, null, 2));

    if (trip.heroImage) {
      const blob = dataUrlToBlob(trip.heroImage);
      if (blob) {
        const ext = blob.type.includes("png") ? "png" : "jpg";
        const coverFilename = `${trip.id}.${ext}`;
        keepCoverFiles.add(coverFilename);
        await writeBlobFile(coversDir, coverFilename, blob);
      }
    }
  }

  await pruneStaleFiles(tripsDir, keepTripFiles);
  await pruneStaleFiles(coversDir, keepCoverFiles);
}

async function hasWritePermission(handle: FSHandleWithPerm): Promise<boolean> {
  if (!handle.queryPermission) return true;
  try {
    const state = await handle.queryPermission({ mode: "readwrite" });
    return state === "granted";
  } catch {
    return false;
  }
}

export async function getLocalFolderInfo(): Promise<LocalFolderInfo> {
  const opfsActive = isOpfsSupported();
  const savedWorkspace = await idbGet<DeviceWorkspaceSnapshot>(
    STORE_WORKSPACE,
    WORKSPACE_KEY
  );
  const lastSyncedAt = savedWorkspace?.updatedAt ?? null;

  if (!isDirectoryPickerSupported()) {
    return {
      status: "unsupported",
      folderName: null,
      opfsActive,
      lastSyncedAt,
    };
  }

  const handle = await idbGet<FSHandleWithPerm>(STORE_META, HANDLE_KEY);
  if (!handle) {
    return {
      status: "disconnected",
      folderName: null,
      opfsActive,
      lastSyncedAt,
    };
  }

  const granted = await hasWritePermission(handle);
  return {
    status: granted ? "connected" : "needs-permission",
    folderName: handle.name || "trekko",
    opfsActive,
    lastSyncedAt,
  };
}

/**
 * Prompts user to choose a location or an existing "trekko" folder.
 * If the chosen directory isn't named "trekko", creates/opens a "trekko/" subfolder inside it.
 */
export async function connectTrekkoFolder(
  currentSnapshot: DeviceWorkspaceSnapshot
): Promise<{
  info: LocalFolderInfo;
  restoredWorkspace: DeviceWorkspaceSnapshot | null;
}> {
  const picker = (window as PickerWindow).showDirectoryPicker;
  if (!picker) {
    throw new Error("Folder picker is unavailable in this browser.");
  }

  const picked = (await picker({
    id: "trekko-local-folder",
    mode: "readwrite",
    startIn: "documents",
  })) as FSHandleWithPerm;

  const trekkoDir =
    picked.name.toLowerCase() === "trekko"
      ? picked
      : ((await picked.getDirectoryHandle("trekko", {
          create: true,
        })) as FSHandleWithPerm);

  await idbPut(STORE_META, HANDLE_KEY, trekkoDir);

  const existing = await readJsonFromDir<DeviceWorkspaceSnapshot>(
    trekkoDir,
    WORKSPACE_FILENAME
  );
  const hasExistingTrips = Boolean(existing && Array.isArray(existing.trips) && existing.trips.length > 0);
  const shouldRestore = hasExistingTrips && currentSnapshot.trips.length === 0;

  const toWrite = shouldRestore && existing ? existing : currentSnapshot;
  await writeWorkspaceToDirectory(trekkoDir, toWrite);

  return {
    info: {
      status: "connected",
      folderName: trekkoDir.name || "trekko",
      opfsActive: isOpfsSupported(),
      lastSyncedAt: toWrite.updatedAt,
    },
    restoredWorkspace: shouldRestore ? existing : null,
  };
}

export async function reconnectTrekkoFolder(): Promise<{
  info: LocalFolderInfo;
  restoredWorkspace: DeviceWorkspaceSnapshot | null;
}> {
  const handle = await idbGet<FSHandleWithPerm>(STORE_META, HANDLE_KEY);
  if (!handle) {
    return { info: await getLocalFolderInfo(), restoredWorkspace: null };
  }
  const perm = handle.requestPermission
    ? await handle.requestPermission({ mode: "readwrite" })
    : "granted";
  if (perm !== "granted") {
    return { info: await getLocalFolderInfo(), restoredWorkspace: null };
  }
  const existing = await readJsonFromDir<DeviceWorkspaceSnapshot>(
    handle,
    WORKSPACE_FILENAME
  );
  return {
    info: await getLocalFolderInfo(),
    restoredWorkspace: existing,
  };
}

export async function disconnectTrekkoFolder(): Promise<LocalFolderInfo> {
  await idbDelete(STORE_META, HANDLE_KEY);
  return getLocalFolderInfo();
}

export function syncWorkspaceToDevice(
  snapshot: DeviceWorkspaceSnapshot
): Promise<void> {
  syncChain = syncChain
    .then(async () => {
      await idbPut(STORE_WORKSPACE, WORKSPACE_KEY, snapshot);

      const opfsDir = await getOpfsTrekkoDir();
      if (opfsDir) {
        try {
          await writeWorkspaceToDirectory(opfsDir, snapshot);
        } catch {
          // Ignore OPFS write failures
        }
      }

      const folderHandle = await idbGet<FSHandleWithPerm>(STORE_META, HANDLE_KEY);
      if (folderHandle && (await hasWritePermission(folderHandle))) {
        try {
          await writeWorkspaceToDirectory(folderHandle, snapshot);
        } catch {
          // Folder might have been moved/unmounted
        }
      }
    })
    .catch(() => {
      // Never break UI state updates on background disk write failure
    });

  return syncChain;
}

export async function loadWorkspaceFromDevice(): Promise<DeviceWorkspaceSnapshot | null> {
  const fromIdb = await idbGet<DeviceWorkspaceSnapshot>(
    STORE_WORKSPACE,
    WORKSPACE_KEY
  );
  if (fromIdb && Array.isArray(fromIdb.trips)) {
    return fromIdb;
  }

  const opfsDir = await getOpfsTrekkoDir();
  if (opfsDir) {
    const fromOpfs = await readJsonFromDir<DeviceWorkspaceSnapshot>(
      opfsDir,
      WORKSPACE_FILENAME
    );
    if (fromOpfs && Array.isArray(fromOpfs.trips)) {
      return fromOpfs;
    }
  }

  const folderHandle = await idbGet<FSHandleWithPerm>(STORE_META, HANDLE_KEY);
  if (folderHandle && (await hasWritePermission(folderHandle))) {
    const fromDisk = await readJsonFromDir<DeviceWorkspaceSnapshot>(
      folderHandle,
      WORKSPACE_FILENAME
    );
    if (fromDisk && Array.isArray(fromDisk.trips)) {
      return fromDisk;
    }
  }

  return null;
}

export function downloadWorkspaceJson(snapshot: DeviceWorkspaceSnapshot): void {
  const blob = new Blob([JSON.stringify(snapshot, null, 2)], {
    type: "application/json",
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = WORKSPACE_FILENAME;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export async function parseWorkspaceFile(
  file: File
): Promise<DeviceWorkspaceSnapshot> {
  const text = await file.text();
  const parsed = JSON.parse(text) as Partial<DeviceWorkspaceSnapshot>;
  if (!parsed || !Array.isArray(parsed.trips)) {
    throw new Error("Invalid trekko-workspace.json backup file.");
  }
  return {
    version: 1,
    app: "trekko",
    updatedAt: parsed.updatedAt ?? new Date().toISOString(),
    userName: parsed.userName?.trim() || "You",
    currency: parsed.currency ?? "INR",
    activeTripId: parsed.activeTripId ?? parsed.trips[0]?.id ?? null,
    trips: parsed.trips,
  };
}
