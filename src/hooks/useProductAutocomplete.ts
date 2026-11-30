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

const MAX_CACHE_SIZE = 60;

export function useProductAutocomplete({
  query,
  categorySlug = null,
  limit = 8,
  debounceMs = 280,
  enabled = true,
}: UseProductAutocompleteOptions) {
  const term = normalizeSearchQuery(query);
  const activeScopeKey = `${term.toLowerCase()}|${categorySlug || ""}`;
  const cacheKey = `${activeScopeKey}|${limit}`;

  const [cache, setCache] = useState<Record<string, SearchSuggestion[]>>({});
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
