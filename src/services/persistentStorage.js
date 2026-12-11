// IndexedDB storage for zustand persist. Writes are batched and only count as
// saved once the transaction commits; nothing is written before hydration.

const DB_NAME = 'eom_db';
const STORE_NAME = 'store';
const DB_VERSION = 1;
const DEBOUNCE_MS = 400;
const MAX_WAIT_MS = 2000;

let dbPromise = null;
let writesDisabled = false;
let idbBroken = false;
const hydrated = new Set();       // names whose getItem has finished
const lastWritten = new Map();    // name -> last committed value
const pending = new Map();        // name -> value waiting to be written
const persistedListeners = new Set();
const errorListeners = new Set();
let debounceTimer = null;
let maxWaitTimer = null;
let flushing = null;

const hasIDB = () => typeof indexedDB !== 'undefined' && !idbBroken;

function openDB() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    let request;
    try {
      request = indexedDB.open(DB_NAME, DB_VERSION);
    } catch (e) {
      reject(e);
      return;
    }
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) db.createObjectStore(STORE_NAME);
    };
    request.onsuccess = () => {
      const db = request.result;
      // Let deleteDatabase()/upgrades in other tabs proceed instead of blocking forever.
      db.onversionchange = () => {
        db.close();
        dbPromise = null;
      };
      db.onclose = () => { dbPromise = null; };
      resolve(db);
    };
    request.onerror = () => reject(request.error);
    request.onblocked = () => console.warn('[storage] IndexedDB open blocked by another tab');
  });
  dbPromise.catch(() => { dbPromise = null; });
  return dbPromise;
}

async function runTx(mode, op) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, mode);
    const req = op(tx.objectStore(STORE_NAME));
    tx.oncomplete = () => resolve(req ? req.result : undefined);
    tx.onerror = () => reject(tx.error || (req && req.error));
    tx.onabort = () => reject(tx.error || new Error('IndexedDB transaction aborted'));
  });
}

function reportError(error, context) {
  console.error(`[storage] ${context}:`, error);
  errorListeners.forEach(cb => {
    try { cb(error, context); } catch { /* listener errors are ignored */ }
  });
  try {
    if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function' && typeof CustomEvent !== 'undefined') {
      window.dispatchEvent(new CustomEvent('eom:storage-error', { detail: { error, context } }));
    }
  } catch { /* reporting must never throw */ }
}

function localGet(name) {
  try { return localStorage.getItem(name); } catch { return null; }
}

async function writeOne(name, value) {
  if (hasIDB()) {
    try {
      await runTx('readwrite', store => store.put(value, name));
      return;
    } catch (e) {
      if (e && e.name === 'QuotaExceededError') throw e;
      // IndexedDB unusable (e.g. some private modes) -> fall back to localStorage
      idbBroken = true;
      console.warn('[storage] IndexedDB write failed, falling back to localStorage', e);
    }
  }
  localStorage.setItem(name, value);
}

function clearTimers() {
  clearTimeout(debounceTimer);
  clearTimeout(maxWaitTimer);
  debounceTimer = null;
  maxWaitTimer = null;
}

function scheduleFlush() {
  clearTimeout(debounceTimer);
  debounceTimer = setTimeout(flushStorage, DEBOUNCE_MS);
  if (!maxWaitTimer) maxWaitTimer = setTimeout(flushStorage, MAX_WAIT_MS);
}

/** Write all pending values now. Resolves when they are committed. */
export function flushStorage() {
  clearTimers();
  if (flushing) {
    return flushing.then(() => (pending.size ? flushStorage() : undefined));
  }
  if (pending.size === 0 || writesDisabled) return Promise.resolve();
  const batch = Array.from(pending.entries());
  pending.clear();
  flushing = (async () => {
    for (const [name, value] of batch) {
      try {
        await writeOne(name, value);
        lastWritten.set(name, value);
        persistedListeners.forEach(cb => {
          try { cb(name, value); } catch (e) { console.error('[storage] listener failed', e); }
        });
      } catch (e) {
        reportError(e, `saving "${name}"`);
        // keep the newest value queued so a later flush can retry
        if (!pending.has(name)) pending.set(name, value);
      }
    }
  })().finally(() => { flushing = null; });
  return flushing;
}

export const persistentStorage = {
  async getItem(name) {
    let value = null;
    let source = 'none';
    try {
      if (hasIDB()) {
        try {
          const stored = await runTx('readonly', store => store.get(name));
          if (stored !== undefined && stored !== null) {
            value = stored;
            source = 'idb';
          }
        } catch (e) {
          idbBroken = true;
          console.warn('[storage] IndexedDB read failed, using localStorage', e);
        }
      }
      if (value === null) {
        const legacy = localGet(name);
        if (legacy) {
          value = legacy;
          source = 'localStorage';
          if (hasIDB()) {
            // One-time migration localStorage -> IndexedDB (only remove after commit)
            try {
              await writeOne(name, legacy);
              if (!idbBroken) localStorage.removeItem(name);
            } catch (e) {
              reportError(e, `migrating "${name}" to IndexedDB`);
            }
          }
        }
      }
    } finally {
      hydrated.add(name);
    }
    if (value !== null) lastWritten.set(name, value);
    persistentStorage.lastSource = source;
    return value;
  },

  // Returns false if the write was dropped (before hydration or after a reset).
  setItem(name, value) {
    // Never persist before the stored data has been loaded (would overwrite it with defaults).
    if (!hydrated.has(name) || writesDisabled) return false;
    if (lastWritten.get(name) === value && !pending.has(name)) return true;
    pending.set(name, value);
    scheduleFlush();
    return true;
  },

  async removeItem(name) {
    pending.delete(name);
    lastWritten.delete(name);
    try {
      if (hasIDB()) await runTx('readwrite', store => store.delete(name));
    } catch (e) {
      reportError(e, `removing "${name}"`);
    }
    try { localStorage.removeItem(name); } catch { /* ignore */ }
  },

  lastSource: 'none'
};

/** Last committed value (avoids re-reading IndexedDB, e.g. for backups). */
export const getLastPersisted = (name) => lastWritten.get(name) ?? null;

/** Subscribe to successful writes: cb(name, value). Returns unsubscribe. */
export function onPersisted(cb) {
  persistedListeners.add(cb);
  return () => persistedListeners.delete(cb);
}

/** Subscribe to storage errors: cb(error, context). Returns unsubscribe. */
export function onStorageError(cb) {
  errorListeners.add(cb);
  return () => errorListeners.delete(cb);
}

/** Stop all writes (used before a factory reset deletes the database). */
export function disableStorageWrites() {
  writesDisabled = true;
  pending.clear();
  clearTimers();
}

/** Close the cached connection (e.g. right before indexedDB.deleteDatabase). */
export async function closeStorage() {
  if (!dbPromise) return;
  try {
    const db = await dbPromise;
    db.close();
  } catch { /* ignore */ }
  dbPromise = null;
}

/** Ask the browser not to evict our data under storage pressure (PWA). */
export async function requestPersistentStorage() {
  try {
    if (typeof navigator !== 'undefined' && navigator.storage && navigator.storage.persist) {
      if (await navigator.storage.persisted()) return true;
      return await navigator.storage.persist();
    }
  } catch { /* not supported */ }
  return false;
}

// Flush when the tab is hidden or closed so the last ~0.4 s of changes are not lost.
if (typeof window !== 'undefined') {
  const flushNow = () => { flushStorage(); };
  window.addEventListener('pagehide', flushNow);
  window.addEventListener('beforeunload', flushNow);
  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') flushNow();
    });
  }
}
