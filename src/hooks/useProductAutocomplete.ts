"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import type { SearchSuggestion } from "@/lib/data";
import {
  normalizeSearchQuery,
  indexLocalSuggestionItem,
  matchLocalSuggestions,
  type IndexedLocalEntry,
} from "@/lib/search-utils";

type UseProductAutocompleteOptions = {
  query: string;
  categorySlug?: string | null;
  categoryName?: string | null;
  limit?: number;
  debounceMs?: number;
  enabled?: boolean;
};

const MAX_CACHE_SIZE = 120;
const FRESH_TTL_MS = 30_000;
const STALE_TTL_MS = 120_000;

const MAX_LOCAL_POOL = 200;
const LEGACY_BOOTSTRAP_STORAGE_KEY = "pineapple-search-bootstrap-v1";
const BOOTSTRAP_STORAGE_KEY = "pineapple-search-bootstrap-v2";
const BOOTSTRAP_TTL_MS = 60_000;

type CacheRecord = {
  items: SearchSuggestion[];
  fetchedAt: number;
};

// Shared session suggestion cache and lightweight normalized local index pool
const SHARED_SUGGESTION_CACHE = new Map<string, CacheRecord>();
const LOCAL_PRODUCT_POOL = new Map<string, IndexedLocalEntry<SearchSuggestion>>();
const POOL_LISTENERS = new Set<() => void>();
let poolVersionCounter = 0;
let bootstrapPromise: Promise<void> | null = null;
let bootstrapFetchedAt = 0;
let sessionStorageRestored = false;

function notifyPoolListeners() {
  poolVersionCounter++;
  for (const fn of POOL_LISTENERS) {
    try { fn(); } catch {}
  }
}

export function seedLocalProducts(items: SearchSuggestion[] | null | undefined) {
  if (!Array.isArray(items) || items.length === 0) return;
  let changed = false;
  for (const item of items) {
    if (!item?.id || !item?.slug) continue;
    if (LOCAL_PRODUCT_POOL.has(item.id)) {
      LOCAL_PRODUCT_POOL.delete(item.id);
    }
    LOCAL_PRODUCT_POOL.set(item.id, indexLocalSuggestionItem(item));
    changed = true;
  }
  while (LOCAL_PRODUCT_POOL.size > MAX_LOCAL_POOL) {
    const oldest = LOCAL_PRODUCT_POOL.keys().next().value;
    if (!oldest) break;
    LOCAL_PRODUCT_POOL.delete(oldest);
  }
  if (changed) notifyPoolListeners();
}

function restoreBootstrapFromSession(): boolean {
  if (sessionStorageRestored || typeof window === "undefined") return false;
  sessionStorageRestored = true;
  try {
    sessionStorage.removeItem(LEGACY_BOOTSTRAP_STORAGE_KEY);
    const raw = sessionStorage.getItem(BOOTSTRAP_STORAGE_KEY);
    if (!raw) return false;
    const parsed = JSON.parse(raw) as { ts?: number; items?: SearchSuggestion[] };
    if (
      parsed &&
      typeof parsed.ts === "number" &&
      Date.now() - parsed.ts < BOOTSTRAP_TTL_MS &&
      Array.isArray(parsed.items) &&
      parsed.items.every((item) => Number(item?.price) > 0)
    ) {
      bootstrapFetchedAt = parsed.ts;
      seedLocalProducts(parsed.items);
      return true;
    }
  } catch {
    // ignore storage errors
  }
  return false;
}

export function warmSearchBootstrap(limit = 48): Promise<void> {
  if (typeof window === "undefined") return Promise.resolve();
  restoreBootstrapFromSession();
  if (Date.now() - bootstrapFetchedAt < BOOTSTRAP_TTL_MS && LOCAL_PRODUCT_POOL.size > 0) {
    return Promise.resolve();
  }
  if (bootstrapPromise) return bootstrapPromise;

  bootstrapPromise = fetch(`/api/search/suggestions?bootstrap=1&limit=${limit}`, {
    method: "GET",
    cache: "no-store",
    headers: { Accept: "application/json" },
  })
    .then((res) => (res.ok ? res.json() : null))
    .then((data) => {
      if (data && Array.isArray(data.items) && data.items.length > 0) {
        bootstrapFetchedAt = Date.now();
        seedLocalProducts(data.items as SearchSuggestion[]);
        try {
          sessionStorage.setItem(
            BOOTSTRAP_STORAGE_KEY,
            JSON.stringify({ ts: bootstrapFetchedAt, items: (data.items as SearchSuggestion[]).slice(0, 48) }),
          );
        } catch {
          // ignore storage quota errors
        }
      }
    })
    .catch(() => {})
    .finally(() => {
      bootstrapPromise = null;
    });

  return bootstrapPromise;
}

function writeSharedCache(key: string, items: SearchSuggestion[]) {
  if (SHARED_SUGGESTION_CACHE.has(key)) {
    SHARED_SUGGESTION_CACHE.delete(key);
  }
  SHARED_SUGGESTION_CACHE.set(key, {
    items,
    fetchedAt: Date.now(),
  });
  while (SHARED_SUGGESTION_CACHE.size > MAX_CACHE_SIZE) {
    const oldestKey = SHARED_SUGGESTION_CACHE.keys().next().value;
    if (!oldestKey) break;
    SHARED_SUGGESTION_CACHE.delete(oldestKey);
  }
  seedLocalProducts(items);
}

function readFreshSnapshot(): Record<string, SearchSuggestion[]> {
  const now = Date.now();
  const out: Record<string, SearchSuggestion[]> = {};
  for (const [k, entry] of SHARED_SUGGESTION_CACHE.entries()) {
    if (now - entry.fetchedAt < STALE_TTL_MS) {
      out[k] = entry.items;
    } else {
      SHARED_SUGGESTION_CACHE.delete(k);
    }
  }
  return out;
}

export function useProductAutocomplete({
  query,
  categorySlug = null,
  categoryName = null,
  limit = 8,
  debounceMs = 80,
  enabled = true,
}: UseProductAutocompleteOptions) {
  const term = normalizeSearchQuery(query);
  const activeScopeKey = `${term.toLowerCase()}|${categorySlug || ""}`;
  const cacheKey = `${activeScopeKey}|${limit}`;

  const [cache, setCache] = useState<Record<string, SearchSuggestion[]>>(() => readFreshSnapshot());
  const [poolVersion, setPoolVersion] = useState<number>(poolVersionCounter);
  const [errorState, setErrorState] = useState<{ key: string; message: string } | null>(null);
  const [retryTick, setRetryTick] = useState(0);
  const [activeState, setActiveState] = useState<{ key: string; index: number }>({ key: "", index: -1 });

  const reqIdRef = useRef(0);
  const abortRef = useRef<AbortController | null>(null);

  // Subscribe cleanly to local pool updates from bootstrap & sibling search inputs
  useEffect(() => {
    const onPoolUpdate = () => setPoolVersion(poolVersionCounter);
    POOL_LISTENERS.add(onPoolUpdate);
    const restored = restoreBootstrapFromSession();
    let syncTimer: ReturnType<typeof setTimeout> | null = null;
    if (restored) {
      syncTimer = setTimeout(onPoolUpdate, 0);
    }
    return () => {
      POOL_LISTENERS.delete(onPoolUpdate);
      if (syncTimer) clearTimeout(syncTimer);
    };
  }, []);

  const serverItems = term ? cache[cacheKey] : undefined;
  const currentError = term && errorState?.key === cacheKey && serverItems === undefined ? errorState.message : null;

  // Synchronous sub-millisecond local matching across lightweight cached/bootstrapped products
  const localItems = useMemo(() => {
    if (!term || serverItems !== undefined) return [];
    // Reference poolVersion so useMemo refreshes whenever pool receives new items
    void poolVersion;
    if (LOCAL_PRODUCT_POOL.size === 0) return [];
    return matchLocalSuggestions(LOCAL_PRODUCT_POOL.values(), term, limit, categoryName);
  }, [term, limit, categoryName, serverItems, poolVersion]);

  const ready = Boolean(term && (serverItems !== undefined || currentError !== null));
  const loading = Boolean(term && serverItems === undefined && currentError === null);
  const hasLocalMatches = Boolean(term && serverItems === undefined && localItems.length > 0);
  const items = serverItems !== undefined ? serverItems : (term && currentError === null ? localItems : []);
  const activeIndex = activeState.key === activeScopeKey ? activeState.index : -1;

  const setActiveIndex = (next: number | ((prev: number) => number)) => {
    setActiveState((prev) => {
      const base = prev.key === activeScopeKey ? prev.index : -1;
      const resolved = typeof next === "function" ? next(base) : next;
      return { key: activeScopeKey, index: resolved };
    });
  };

  useEffect(() => {
    if (!enabled) return;

    if (!term) {
      if (abortRef.current) {
        abortRef.current.abort();
        abortRef.current = null;
      }
      reqIdRef.current++;
      return;
    }

    // Ensure bootstrap lightweight pool is warmed once on search use
    void warmSearchBootstrap(48);

    // Check fresh/stale cache entries
    const sharedEntry = SHARED_SUGGESTION_CACHE.get(cacheKey);
    const age = sharedEntry ? Date.now() - sharedEntry.fetchedAt : Infinity;

    if (sharedEntry && age < FRESH_TTL_MS) {
      const hitTimer = setTimeout(() => {
        setCache((prev) => (prev[cacheKey] === sharedEntry.items ? prev : { ...prev, [cacheKey]: sharedEntry.items }));
      }, 0);
      return () => clearTimeout(hitTimer);
    }

    // If stale (<120s), render stale items immediately while quietly refreshing in background
    const isStaleRevalidate = Boolean(sharedEntry && age < STALE_TTL_MS);
    if (isStaleRevalidate && sharedEntry) {
      setTimeout(() => {
        setCache((prev) => (prev[cacheKey] === sharedEntry.items ? prev : { ...prev, [cacheKey]: sharedEntry.items }));
      }, 0);
    }

    const currentId = ++reqIdRef.current;
    const timer = setTimeout(async () => {
      if (abortRef.current) {
        abortRef.current.abort();
      }
      const controller = new AbortController();
      abortRef.current = controller;

      try {
        const params = new URLSearchParams({
          q: term,
          limit: String(limit),
        });
        if (categorySlug) params.set("cat", categorySlug);

        const res = await fetch(`/api/search/suggestions?${params.toString()}`, {
          method: "GET",
          cache: "no-store",
          signal: controller.signal,
          headers: { Accept: "application/json" },
        });
        const data = await res.json().catch(() => null);

        if (currentId !== reqIdRef.current) return;

        if (!res.ok || data?.unavailable || data?.error) {
          if (!isStaleRevalidate) {
            setErrorState({
              key: cacheKey,
              message: data?.error || "Search is temporarily unavailable. Please try again.",
            });
          }
          return;
        }

        const nextItems: SearchSuggestion[] = Array.isArray(data?.items) ? data.items : [];
        writeSharedCache(cacheKey, nextItems);
        setErrorState((prev) => (prev?.key === cacheKey ? null : prev));
        setCache((prev) => {
          const keys = Object.keys(prev);
          const next = { ...prev, [cacheKey]: nextItems };
          if (keys.length >= MAX_CACHE_SIZE) {
            delete next[keys[0]];
          }
          return next;
        });
      } catch (err) {
        if (err instanceof DOMException && err.name === "AbortError") return;
        if (currentId !== reqIdRef.current) return;
        if (!isStaleRevalidate) {
          setErrorState({
            key: cacheKey,
            message: "Search is temporarily unavailable. Please try again.",
          });
        }
      }
    }, debounceMs);

    return () => {
      clearTimeout(timer);
      if (abortRef.current) {
        abortRef.current.abort();
        abortRef.current = null;
      }
    };
  }, [term, categorySlug, limit, debounceMs, enabled, cacheKey, retryTick]);

  const retry = () => {
    SHARED_SUGGESTION_CACHE.delete(cacheKey);
    setErrorState((prev) => (prev?.key === cacheKey ? null : prev));
    setCache((prev) => {
      if (!(cacheKey in prev)) return prev;
      const next = { ...prev };
      delete next[cacheKey];
      return next;
    });
    setRetryTick((t) => t + 1);
  };

  const reset = () => {
    if (abortRef.current) {
      abortRef.current.abort();
      abortRef.current = null;
    }
    reqIdRef.current++;
    setErrorState(null);
    setActiveState({ key: "", index: -1 });
  };

  return {
    term,
    items,
    loading,
    hasLocalMatches,
    error: currentError,
    ready,
    activeIndex,
    setActiveIndex,
    retry,
    reset,
    warmBootstrap: warmSearchBootstrap,
  };
}
