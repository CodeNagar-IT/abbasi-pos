import type { PosDatabaseSnapshot } from './types';
import { createInitialSnapshot } from './seed';

const DB_NAME = 'abbasi_pos_local_db';
const DB_VERSION = 1;
const STORE_NAME = 'snapshot';
const SNAPSHOT_KEY = 'current';
const FALLBACK_STORAGE_KEY = 'abbasi_pos_snapshot_v1';

function canUseIndexedDb(): boolean {
  return typeof window !== 'undefined' && typeof window.indexedDB !== 'undefined';
}

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = window.indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('Failed to open IndexedDB'));
  });
}

function readFallback(): PosDatabaseSnapshot | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(FALLBACK_STORAGE_KEY);
    if (!raw) return null;
    return JSON.parse(raw) as PosDatabaseSnapshot;
  } catch {
    return null;
  }
}

function writeFallback(snapshot: PosDatabaseSnapshot): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(FALLBACK_STORAGE_KEY, JSON.stringify(snapshot));
  } catch {
    // Storage quota exceeded or restricted mode
  }
}

/**
 * Loads the persisted local-first snapshot from IndexedDB (falling back to localStorage),
 * or seeds a fresh database on first launch.
 */
export async function loadLocalSnapshot(): Promise<PosDatabaseSnapshot> {
  if (canUseIndexedDb()) {
    try {
      const db = await openDatabase();
      const loaded = await new Promise<PosDatabaseSnapshot | undefined>((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, 'readonly');
        const store = tx.objectStore(STORE_NAME);
        const req = store.get(SNAPSHOT_KEY);
        req.onsuccess = () => resolve(req.result as PosDatabaseSnapshot | undefined);
        req.onerror = () => reject(req.error ?? new Error('Failed to read snapshot'));
      });
      db.close();
      if (loaded && typeof loaded === 'object' && Array.isArray(loaded.products)) {
        return {
          ...loaded,
          settings: {
            ...loaded.settings,
            roundingMode: loaded.settings?.roundingMode ?? 'off',
          },
          supplierReturnBucket: Array.isArray(loaded.supplierReturnBucket)
            ? loaded.supplierReturnBucket
            : [],
        };
      }
    } catch {
      // Fall through to localStorage fallback
    }
  }

  const fallback = readFallback();
  if (fallback && Array.isArray(fallback.products)) {
    return {
      ...fallback,
      settings: {
        ...fallback.settings,
        roundingMode: fallback.settings?.roundingMode ?? 'off',
      },
      supplierReturnBucket: Array.isArray(fallback.supplierReturnBucket)
        ? fallback.supplierReturnBucket
        : [],
    };
  }

  const initial = createInitialSnapshot();
  await saveLocalSnapshot(initial);
  return initial;
}

/**
 * Persists the entire local POS snapshot atomically so power/internet outages
 * never interrupt billing or drop outbox events.
 */
export async function saveLocalSnapshot(snapshot: PosDatabaseSnapshot): Promise<void> {
  const stamped: PosDatabaseSnapshot = {
    ...snapshot,
    exportedAt: new Date().toISOString(),
  };

  if (canUseIndexedDb()) {
    try {
      const db = await openDatabase();
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        const store = tx.objectStore(STORE_NAME);
        store.put(stamped, SNAPSHOT_KEY);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error ?? new Error('Failed to write snapshot'));
      });
      db.close();
    } catch {
      writeFallback(stamped);
      return;
    }
  }

  writeFallback(stamped);
}

/** Triggers a one-click local JSON backup download (zero hardcoded machine paths). */
export function downloadBackupJson(snapshot: PosDatabaseSnapshot): string {
  const stamp = new Date()
    .toISOString()
    .replace(/[:.]/g, '-')
    .slice(0, 19);
  const filename = `abbasi-pos-backup-${stamp}.json`;
  const payload = JSON.stringify(
    {
      ...snapshot,
      exportedAt: new Date().toISOString(),
    },
    null,
    2,
  );
  const blob = new Blob([payload], { type: 'application/json;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return filename;
}
