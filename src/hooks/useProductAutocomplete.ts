"use client";
import { useEffect, useRef, useState } from "react";
import type { SearchSuggestion } from "@/lib/data";
import { normalizeSearchQuery } from "@/lib/search-utils";

type UseProductAutocompleteOptions = {
  query: string;
  categorySlug?: string | null;
  limit?: number;
  debounceMs?: number;
  enabled?: boolean;
};

const MAX_CACHE_SIZE = 80;
const CLIENT_CACHE_TTL_MS = 30_000;

// Shared session cache across desktop search bar and mobile search modal
const SHARED_SUGGESTION_CACHE = new Map<string, { items: SearchSuggestion[]; expiresAt: number }>();

function readFreshCacheSnapshot(): Record<string, SearchSuggestion[]> {
  const now = Date.now();
  const out: Record<string, SearchSuggestion[]> = {};
  for (const [key, entry] of SHARED_SUGGESTION_CACHE.entries()) {
    if (entry.expiresAt > now) {
      out[key] = entry.items;
    } else {
      SHARED_SUGGESTION_CACHE.delete(key);
    }
  }
  return out;
}

function writeSharedCache(key: string, items: SearchSuggestion[]) {
  if (SHARED_SUGGESTION_CACHE.has(key)) {
    SHARED_SUGGESTION_CACHE.delete(key);
  }
  SHARED_SUGGESTION_CACHE.set(key, {
    items,
    expiresAt: Date.now() + CLIENT_CACHE_TTL_MS,
  });
  while (SHARED_SUGGESTION_CACHE.size > MAX_CACHE_SIZE) {
    const oldestKey = SHARED_SUGGESTION_CACHE.keys().next().value;
    if (!oldestKey) break;
    SHARED_SUGGESTION_CACHE.delete(oldestKey);
  }
}

export function useProductAutocomplete({
  query,
  categorySlug = null,
  limit = 8,
  debounceMs = 200,
  enabled = true,
}: UseProductAutocompleteOptions) {
  const term = normalizeSearchQuery(query);
  const activeScopeKey = `${term.toLowerCase()}|${categorySlug || ""}`;
  const cacheKey = `${activeScopeKey}|${limit}`;

  const [cache, setCache] = useState<Record<string, SearchSuggestion[]>>(() => readFreshCacheSnapshot());
  const [errorState, setErrorState] = useState<{ key: string; message: string } | null>(null);
  const [retryTick, setRetryTick] = useState(0);
  const [activeState, setActiveState] = useState<{ key: string; index: number }>({ key: "", index: -1 });

  const reqIdRef = useRef(0);
  const abortRef = useRef<AbortController | null>(null);

  const cachedItems = term ? cache[cacheKey] : undefined;
  const currentError = term && errorState?.key === cacheKey && cachedItems === undefined ? errorState.message : null;
  const ready = Boolean(term && (cachedItems !== undefined || currentError !== null));
  const loading = Boolean(term && !ready);
  const items = ready && currentError === null ? (cachedItems ?? []) : [];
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

    if (!term || cachedItems !== undefined) {
      if (abortRef.current) {
        abortRef.current.abort();
        abortRef.current = null;
      }
      reqIdRef.current++;
      return;
    }

    // Hydrate from shared cache asynchronously if another instance populated it after mount
    const sharedHit = SHARED_SUGGESTION_CACHE.get(cacheKey);
    if (sharedHit && sharedHit.expiresAt > Date.now()) {
      const hitTimer = setTimeout(() => {
        setCache((prev) => (prev[cacheKey] === sharedHit.items ? prev : { ...prev, [cacheKey]: sharedHit.items }));
      }, 0);
      return () => clearTimeout(hitTimer);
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
          signal: controller.signal,
          headers: { Accept: "application/json" },
        });
        const data = await res.json().catch(() => null);

        if (currentId !== reqIdRef.current) return;

        if (!res.ok || data?.unavailable || data?.error) {
          setErrorState({
            key: cacheKey,
            message: data?.error || "Search is temporarily unavailable. Please try again.",
          });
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
        setErrorState({
          key: cacheKey,
          message: "Search is temporarily unavailable. Please try again.",
        });
      }
    }, debounceMs);

    return () => {
      clearTimeout(timer);
      if (abortRef.current) {
        abortRef.current.abort();
        abortRef.current = null;
      }
    };
  }, [term, categorySlug, limit, debounceMs, enabled, cacheKey, cachedItems, retryTick]);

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
    error: currentError,
    ready,
    activeIndex,
    setActiveIndex,
    retry,
    reset,
  };
}
