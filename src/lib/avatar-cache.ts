const DB_NAME = "disband-avatar-cache";
const STORE = "avatars";
const MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
const MAX_ENTRIES = 200;
const MAX_BLOB_BYTES = 2 * 1024 * 1024;
const PRUNE_EVERY_MS = 10 * 60 * 1000;

interface AvatarRow {
  url: string;
  blob: Blob;
  fetchedAt: number;
}

const objectUrls = new Map<string, string>();
// Saves already started this session, so one person in five lists is fetched
// and stored once, not five times.
const storing = new Set<string>();
let lastPrune = 0;

function dbSupported(): boolean {
  return typeof window !== "undefined" && typeof indexedDB !== "undefined";
}

/*
 One connection for the session. Every lookup and save used to open its own
 and close it again, so a list of a few hundred avatars opened the database a
 few hundred times while the view was trying to draw.
*/
let dbPromise: Promise<IDBDatabase> | null = null;
function openDb(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      req.result.createObjectStore(STORE, { keyPath: "url" });
    };
    req.onsuccess = () => {
      const db = req.result;
      // Another tab upgrading, or the browser closing it: open afresh next time.
      db.onversionchange = () => {
        db.close();
        dbPromise = null;
      };
      db.onclose = () => {
        dbPromise = null;
      };
      resolve(db);
    };
    req.onerror = () => {
      dbPromise = null;
      reject(req.error ?? new Error("idb open failed"));
    };
  });
  return dbPromise;
}

function tx<T>(mode: IDBTransactionMode, run: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return openDb().then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        const t = db.transaction(STORE, mode);
        const req = run(t.objectStore(STORE));
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error ?? new Error("idb request failed"));
      }),
  );
}

/**
 * The cached copy if this session already has it, synchronously, so an
 * avatar that remounts (switching to Home and back) draws from the cache on
 * its first frame instead of loading the remote image and swapping.
 */
export function peekCachedAvatarUrl(remoteUrl: string | null | undefined): string | null {
  return remoteUrl ? objectUrls.get(remoteUrl) ?? null : null;
}

export async function getCachedAvatarUrl(remoteUrl: string): Promise<string | null> {
  try {
    const hit = objectUrls.get(remoteUrl);
    if (hit) return hit;
    if (!dbSupported()) return null;
    const row = await tx<AvatarRow | undefined>("readonly", (s) => s.get(remoteUrl));
    if (!row || Date.now() - row.fetchedAt > MAX_AGE_MS) return null;
    const existing = objectUrls.get(remoteUrl);
    if (existing) return existing;
    const objectUrl = URL.createObjectURL(row.blob);
    objectUrls.set(remoteUrl, objectUrl);
    return objectUrl;
  } catch {
    return null;
  }
}

function whenIdle(run: () => void) {
  const w = window as Window & { requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number };
  if (w.requestIdleCallback) w.requestIdleCallback(run, { timeout: 4000 });
  else window.setTimeout(run, 300);
}

/**
 * Saves an avatar for next time. Runs when the browser is idle, never twice
 * for one URL, so it doesn't compete with drawing the view that showed it.
 */
export async function storeAvatar(remoteUrl: string): Promise<void> {
  if (!dbSupported() || objectUrls.has(remoteUrl) || storing.has(remoteUrl)) return;
  // Local previews (an image picked but not yet saved) are already in
  // memory; fetching blob:/data: URLs is also blocked by our CSP.
  if (!/^https?:/i.test(remoteUrl)) return;
  storing.add(remoteUrl);
  await new Promise<void>((resolve) => whenIdle(resolve));
  try {
    const res = await fetch(remoteUrl, { mode: "cors", credentials: "omit" });
    if (!res.ok) return;
    const blob = await res.blob();
    if (!blob.size || blob.size > MAX_BLOB_BYTES) return;
    await tx("readwrite", (s) => s.put({ url: remoteUrl, blob, fetchedAt: Date.now() } as AvatarRow));
    void prune();
  } catch {
    // Best effort: the image still shows from the network.
  }
}

/** Keeps the newest MAX_ENTRIES, checked at most every ten minutes. */
async function prune() {
  if (Date.now() - lastPrune < PRUNE_EVERY_MS) return;
  lastPrune = Date.now();
  try {
    const count = await tx<number>("readonly", (s) => s.count());
    if (count <= MAX_ENTRIES) return;
    const rows = await tx<AvatarRow[]>("readonly", (s) => s.getAll());
    const stale = rows.sort((a, b) => a.fetchedAt - b.fetchedAt).slice(0, rows.length - MAX_ENTRIES);
    for (const r of stale) void tx("readwrite", (s) => s.delete(r.url)).catch(() => undefined);
  } catch {
    // Pruning is housekeeping; skip it this time.
  }
}
