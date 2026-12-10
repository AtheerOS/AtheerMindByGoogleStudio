import type { BrokerEnvironment, Candle, CandleResolution } from '../types/trading.ts';

interface CachedCandleEntry {
  key: string;
  candles: Candle[];
  savedAtMs: number;
}

const DB_NAME = 'atheer-candle-cache';
const STORE_NAME = 'candles';
const DB_VERSION = 1;

function openCacheDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME, { keyPath: 'key' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function getCachedCandles(
  environment: BrokerEnvironment,
  epic: string,
  resolution: CandleResolution,
  maxAgeMs = 180_000
): Promise<Candle[] | null> {
  const db = await openCacheDb();
  if (!db) return null;
  const key = `${environment}:${epic}:${resolution}`;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const req = store.get(key);
      req.onsuccess = () => {
        const record = req.result as CachedCandleEntry | undefined;
        if (!record || !Array.isArray(record.candles) || record.candles.length === 0) {
          resolve(null);
          return;
        }
        if (Date.now() - record.savedAtMs > maxAgeMs) {
          resolve(null);
          return;
        }
        resolve(record.candles);
      };
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function putCachedCandles(
  environment: BrokerEnvironment,
  epic: string,
  resolution: CandleResolution,
  candles: Candle[]
): Promise<void> {
  if (!Array.isArray(candles) || candles.length === 0) return;
  const db = await openCacheDb();
  if (!db) return;
  const key = `${environment}:${epic}:${resolution}`;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      const payload: CachedCandleEntry = {
        key,
        candles: candles.slice(-300),
        savedAtMs: Date.now(),
      };
      store.put(payload);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}
