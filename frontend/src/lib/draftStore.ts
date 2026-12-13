import type { Workout } from './training';

// Minimal IndexedDB store for strength and cardio drafts (S02), isolated per account and draft id.
// The browser may evict this data; it is a local safety net, not the source of truth.

export type RestTimer = { total: number; endsAt: number | null; pausedLeft: number | null };

export type LocalDraft<T = Workout> = {
  key: string; // `${username}:${workoutId}`
  username: string;
  workoutId: string; // strength workout id or cardio id (both UUIDs)
  kind?: 'cardio'; // absent = strength (S01 records)
  workout: T; // latest local edits
  baseRevision: number; // server revision the local edits build on
  editSeq: number; // increments on every local edit
  syncedSeq: number; // last editSeq the server confirmed
  timer: RestTimer | null;
  updatedAt: number;
};

const DB_NAME = 'replog';
const STORE = 'drafts';

let dbPromise: Promise<IDBDatabase> | null = null;

function open(): Promise<IDBDatabase> {
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      if (typeof indexedDB === 'undefined') return reject(new Error('IndexedDB unavailable'));
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => {
        const store = req.result.createObjectStore(STORE, { keyPath: 'key' });
        store.createIndex('username', 'username');
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error ?? new Error('IndexedDB open failed'));
      req.onblocked = () => reject(new Error('IndexedDB blocked'));
    });
    dbPromise.catch(() => {
      dbPromise = null;
    });
  }
  return dbPromise;
}

function tx<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T> | void): Promise<T | undefined> {
  return open().then(
    (db) =>
      new Promise<T | undefined>((resolve, reject) => {
        const t = db.transaction(STORE, mode);
        const req = fn(t.objectStore(STORE));
        let result: T | undefined;
        if (req) req.onsuccess = () => (result = req.result);
        t.oncomplete = () => resolve(result);
        t.onerror = () => reject(t.error ?? new Error('IndexedDB error'));
        t.onabort = () => reject(t.error ?? new Error('IndexedDB aborted'));
      }),
  );
}

export const draftKey = (username: string, workoutId: string) => `${username}:${workoutId}`;

export const loadDraft = <T = Workout>(username: string, workoutId: string) => tx<LocalDraft<T>>('readonly', (s) => s.get(draftKey(username, workoutId)));

/** Resolves only after the transaction committed (durable write). */
export const saveDraft = <T>(d: LocalDraft<T>) => tx('readwrite', (s) => s.put(d)).then(() => undefined);

export const deleteDraft = (username: string, workoutId: string) => tx('readwrite', (s) => s.delete(draftKey(username, workoutId))).then(() => undefined);

export async function listDrafts(username: string): Promise<LocalDraft<unknown>[]> {
  const all = await tx<LocalDraft<unknown>[]>('readonly', (s) => s.index('username').getAll(username));
  return all ?? [];
}

export const hasPending = (d: LocalDraft<unknown>) => d.editSeq > d.syncedSeq;

/** Removes every draft of this account from this device (logout). */
export async function clearUser(username: string): Promise<void> {
  const all = await listDrafts(username);
  await tx('readwrite', (s) => {
    for (const d of all) s.delete(d.key);
  });
}

/** True when a test write succeeds; the UI warns loudly otherwise. */
export async function storageWorks(): Promise<boolean> {
  try {
    await open();
    return true;
  } catch {
    return false;
  }
}

// ---- S04: restore epoch marker -----------------------------------------------------------------
// Stored in the same IndexedDB store as the drafts (no `username` field, so it is not in the username index):
// if the browser evicts the drafts, the marker goes with them.
type EpochMarker = { key: string; epoch: number };
const markerKey = (username: string) => `meta:epoch:${username}`;

/**
 * Called after every successful session check. When the server's data epoch differs from the one these local
 * drafts were made under, a backup was restored: the old drafts must never be synced over the restored data,
 * so they are removed. Returns how many drafts were removed.
 */
export async function reconcileEpoch(username: string, epoch: number): Promise<number> {
  const marker = await tx<EpochMarker>('readonly', (s) => s.get(markerKey(username)));
  let removed = 0;
  if (marker && marker.epoch !== epoch) {
    removed = (await listDrafts(username)).length;
    await clearUser(username);
  }
  if (!marker || marker.epoch !== epoch) await tx('readwrite', (s) => s.put({ key: markerKey(username), epoch } satisfies EpochMarker));
  return removed;
}

/** Removes every draft and the epoch marker of this account (logout, "clear this device"). */
export async function clearAccountData(username: string): Promise<void> {
  await clearUser(username);
  await tx('readwrite', (s) => s.delete(markerKey(username)));
}
