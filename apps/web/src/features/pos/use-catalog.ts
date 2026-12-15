import { useCallback, useEffect, useRef, useState } from "react";
import { posApi } from "./pos-api";
import type { CatalogItem } from "./pos-cart";

// The till's own copy of the catalogue in IndexedDB, so the screen is usable the moment it opens; the
// server is then asked only for what changed. Selling itself still needs the connection.
interface Stored {
  asOf: string;
  items: CatalogItem[];
  stock: Record<string, string>;
}

const REFRESH_MS = 60_000;

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open("erp-pos", 1);
    request.onupgradeneeded = () => request.result.createObjectStore("catalog");
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("IndexedDB unavailable"));
  });
}

async function run<T>(mode: IDBTransactionMode, work: (store: IDBObjectStore) => IDBRequest<T>): Promise<T | undefined> {
  try {
    const db = await open();
    try {
      return await new Promise<T>((resolve, reject) => {
        const tx = db.transaction("catalog", mode);
        const request = work(tx.objectStore("catalog"));
        tx.oncomplete = () => resolve(request.result);
        tx.onerror = () => reject(tx.error ?? new Error("IndexedDB failed"));
      });
    } finally {
      db.close();
    }
  } catch {
    return undefined;
  }
}

export function useCatalog(registerId: string): { items: CatalogItem[]; stock: Record<string, string>; ready: boolean; failed: boolean; refresh: () => Promise<void> } {
  const [failed, setFailed] = useState(false);
  const [data, setData] = useState<Stored | null>(null);
  const latest = useRef<Stored | null>(null);

  const refresh = useCallback(async () => {
    const current = latest.current;
    try {
      const delta = await posApi.catalog(registerId, current?.asOf);
      const items = new Map((current?.items ?? []).map((i) => [i.id, i]));
      for (const item of delta.items) items.set(item.id, item);
      const stock = { ...current?.stock };
      for (const row of delta.stock) stock[row.itemId] = row.quantity;
      const next = { asOf: delta.asOf, items: [...items.values()], stock };
      latest.current = next;
      setFailed(false);
      setData(next);
      await run("readwrite", (store) => store.put(next, registerId));
    } catch {
      setFailed(true);
    }
  }, [registerId]);

  useEffect(() => {
    let alive = true;
    latest.current = null;
    void (async () => {
      const cached = (await run("readonly", (store) => store.get(registerId))) as Stored | undefined;
      if (!alive) return;
      if (cached) {
        latest.current = cached;
        setData(cached);
      }
      await refresh();
    })();
    const timer = window.setInterval(() => void refresh(), REFRESH_MS);
    return () => {
      alive = false;
      window.clearInterval(timer);
    };
  }, [registerId, refresh]);

  return { items: data?.items ?? [], stock: data?.stock ?? {}, ready: data !== null, failed, refresh };
}
