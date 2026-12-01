"use client";
import Link from "next/link";
import { useEffect, useId, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Search, X, Clock, TrendingUp, ArrowRight, AlertTriangle, RotateCcw, Loader2 } from "lucide-react";
import { getSuggestedProducts } from "@/actions/catalog";
import type { SearchSuggestion, ProductCardData } from "@/lib/data";
import { normalizeSearchQuery } from "@/lib/search-utils";
import { money } from "@/lib/format";
import { useProductAutocomplete, seedLocalProducts, warmSearchBootstrap } from "@/hooks/useProductAutocomplete";
import HighlightMatch from "./HighlightMatch";
import SmartImage from "./SmartImage";

const KEY = "pineapple-recent-searches";
const read = (): string[] => {
  if (typeof window === "undefined") return [];
  try { return JSON.parse(localStorage.getItem(KEY) ?? "[]").slice(0, 8); } catch { return []; }
};
const write = (v: string[]) => {
  if (typeof window === "undefined") return;
  try { localStorage.setItem(KEY, JSON.stringify(v)); } catch {}
};

export default function SearchModal({ popular, onClose }: { popular: string[]; onClose: () => void }) {
  const router = useRouter();
  const listboxId = useId();
  const [q, setQ] = useState("");
  const [recent, setRecent] = useState<string[]>(read);
  const [featured, setFeatured] = useState<ProductCardData[]>([]);
  const [featuredLoading, setFeaturedLoading] = useState(true);
  const inputRef = useRef<HTMLInputElement>(null);
  const optionRefs = useRef<(HTMLAnchorElement | null)[]>([]);

  const {
    term,
    items,
    loading,
    error: acError,
    ready,
    activeIndex,
    setActiveIndex,
    retry,
    reset,
  } = useProductAutocomplete({
    query: q,
    limit: 8,
    debounceMs: 80,
    enabled: true,
  });

  useEffect(() => {
    inputRef.current?.focus();
    void warmSearchBootstrap(48);
    let live = true;
    getSuggestedProducts(8)
      .then((p) => {
        if (!live) return;
        const list = Array.isArray(p) ? p.slice(0, 8) : [];
        setFeatured(list);
        seedLocalProducts(
          list.map((x) => ({
            id: x.id,
            name: x.name,
            slug: x.slug,
            sku: x.sku ?? null,
            brand: x.brand ?? null,
            category: null,
            image: x.image,
            regular_price: x.regular_price,
            sale_price: x.sale_price,
            price: x.price,
          })),
        );
      })
      .catch(() => { if (live) setFeatured([]); })
      .finally(() => { if (live) setFeaturedLoading(false); });
    return () => { live = false; };
  }, []);

  useEffect(() => {
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", esc);
    return () => { document.body.style.overflow = prevOverflow; window.removeEventListener("keydown", esc); };
  }, [onClose]);

  const searching = term.length >= 1;
  const hasError = ready && !!acError;
  const featuredItems: SearchSuggestion[] = featured.map((p) => ({
    id: p.id,
    name: p.name,
    slug: p.slug,
    sku: p.sku ?? null,
    brand: p.brand ?? null,
    category: null,
    image: p.image,
    regular_price: p.regular_price,
    sale_price: p.sale_price,
    price: p.price,
  }));
  const navProducts = searching ? items : featuredItems;

  useEffect(() => {
    if (activeIndex >= 0 && optionRefs.current[activeIndex]) {
      optionRefs.current[activeIndex]?.scrollIntoView({ block: "nearest" });
    }
  }, [activeIndex]);

  function remember(s: string) {
    const v = normalizeSearchQuery(s);
    if (!v) return;
    const next = [v, ...recent.filter((r) => r.toLowerCase() !== v.toLowerCase())].slice(0, 8);
    setRecent(next);
    write(next);
  }

  function submit(s: string) {
    const v = normalizeSearchQuery(s);
    if (!v) return;
    remember(v);
    onClose();
    router.push(`/search?q=${encodeURIComponent(v)}`);
  }

  const removeRecent = (s: string) => { const n = recent.filter((r) => r !== s); setRecent(n); write(n); };
  const clearRecent = () => { setRecent([]); write([]); };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Escape") {
      e.preventDefault();
      onClose();
      return;
    }
    if (e.key === "ArrowDown") {
      e.preventDefault();
      if (navProducts.length > 0) {
        setActiveIndex((prev) => (prev + 1 >= navProducts.length ? 0 : prev + 1));
      }
      return;
    }
    if (e.key === "ArrowUp") {
      e.preventDefault();
      if (navProducts.length > 0) {
        setActiveIndex((prev) => (prev <= 0 ? navProducts.length - 1 : prev - 1));
      }
      return;
    }
    if (e.key === "Enter" && activeIndex >= 0 && navProducts[activeIndex]) {
      e.preventDefault();
      const chosen = navProducts[activeIndex];
      if (term) remember(term);
      onClose();
      router.push(`/product/${chosen.slug}`);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (activeIndex >= 0 && navProducts[activeIndex]) {
      const chosen = navProducts[activeIndex];
      if (term) remember(term);
      onClose();
      router.push(`/product/${chosen.slug}`);
      return;
    }
    submit(term);
  };

  const activeOptionId = activeIndex >= 0 && navProducts[activeIndex] ? `${listboxId}-opt-${activeIndex}` : undefined;
  const chip = "group flex items-center gap-1.5 rounded-full border border-line bg-white px-3.5 py-1.5 text-xs sm:text-sm shadow-2xs transition-all duration-300 hover:border-brand hover:bg-brand hover:text-white";

  return (
    <div role="dialog" aria-modal="true" aria-label="Search" className="fixed inset-0 z-[70] bg-black/60 backdrop-blur-xs [animation:fadeIn_.3s_ease]" onClick={onClose}>
      <div onClick={(e) => e.stopPropagation()} className="flex max-h-[92dvh] flex-col overflow-hidden rounded-b-2xl bg-white shadow-2xl [animation:panelDown_.4s_cubic-bezier(.22,1,.36,1)]">
        <div className="mx-auto flex w-full max-w-3xl flex-col overflow-hidden px-3.5 pb-4 pt-3.5 sm:px-6 sm:pb-8 sm:pt-6">
          <form onSubmit={handleSubmit} role="search" className="flex shrink-0 items-center gap-2 sm:gap-3">
            <div className="group flex flex-1 items-center gap-2 rounded-full border border-line bg-[#f6f8f7] pl-3.5 pr-1.5 shadow-inner transition-all duration-300 focus-within:border-brand focus-within:bg-white focus-within:ring-2 focus-within:ring-brand/10 sm:gap-2.5 sm:pl-5 sm:pr-2">
              {loading ? (
                <Loader2 size={18} className="shrink-0 animate-spin text-brand sm:size-[20px]" aria-hidden="true" />
              ) : (
                <Search size={18} className="shrink-0 text-brand sm:size-[20px]" aria-hidden="true" />
              )}
              <input
                ref={inputRef}
                autoFocus
                type="search"
                role="combobox"
                aria-autocomplete="list"
                aria-controls={listboxId}
                aria-expanded={true}
                aria-activedescendant={activeOptionId}
                value={q}
                onChange={(e) => setQ(e.target.value)}
                onKeyDown={handleKeyDown}
                placeholder="Search products, SKU, category…"
                aria-label="Search products"
                autoComplete="off"
                className="w-full min-w-0 bg-transparent py-2.5 text-sm outline-none placeholder:text-muted/80 sm:py-3.5 sm:text-base [&::-webkit-search-cancel-button]:hidden"
              />
              {q ? (
                <button
                  type="button"
                  aria-label="Clear search"
                  onClick={() => { setQ(""); reset(); inputRef.current?.focus(); }}
                  className="grid h-8 w-8 shrink-0 place-items-center rounded-full text-muted hover:bg-brand-50 hover:text-brand touch-manipulation sm:h-9 sm:w-9"
                >
                  <X size={16} />
                </button>
              ) : (
                <kbd className="mr-1 hidden shrink-0 rounded border border-line bg-white px-2 py-0.5 text-[10px] font-semibold text-muted sm:block">ESC</kbd>
              )}
              <button
                type="submit"
                className="btn btn-primary inline-flex shrink-0 !rounded-full !px-3.5 !py-2 text-[11px] sm:!px-5 sm:!py-2.5 sm:text-xs"
                disabled={!term}
              >
                Search
              </button>
            </div>
            <button type="button" aria-label="Close search" onClick={onClose} className="grid h-10 w-10 shrink-0 place-items-center rounded-full border border-line bg-white text-neutral-800 transition-all hover:border-brand hover:bg-brand hover:text-white touch-manipulation sm:h-11 sm:w-11"><X size={19} /></button>
          </form>

          <div className="mt-3 flex-1 overflow-hidden rounded-xl border border-line bg-white shadow-sm">
            {!searching ? (
              <div className="max-h-[60dvh] overflow-y-auto sm:max-h-[65vh]">
                {recent.length > 0 && (
                  <section className="border-b border-line p-3 sm:p-4">
                    <div className="mb-2 flex items-center justify-between"><h2 className="text-xs font-bold uppercase tracking-wider text-brand">Recent</h2><button type="button" onClick={clearRecent} className="text-[11px] font-semibold text-gold-dark hover:underline">Clear all</button></div>
                    <ul className="flex flex-wrap gap-1.5 sm:gap-2">
                      {recent.map((r) => (
                        <li key={r} className="group/c flex items-center rounded-full border border-line bg-white pl-3.5 pr-1 text-xs shadow-2xs hover:border-brand">
                          <button type="button" onClick={() => submit(r)} className="flex items-center gap-1.5 py-1.5"><Clock size={12} className="text-gold-dark" />{r}</button>
                          <button type="button" aria-label={`Remove ${r}`} onClick={() => removeRecent(r)} className="ml-1 grid h-6 w-6 place-items-center rounded-full text-muted hover:bg-red-50 hover:text-red-600"><X size={12} /></button>
                        </li>
                      ))}
                    </ul>
                  </section>
                )}
                {popular.length > 0 && (
                  <section className="border-b border-line p-3 sm:p-4">
                    <h2 className="mb-2 text-xs font-bold uppercase tracking-wider text-brand">Popular searches</h2>
                    <ul className="flex flex-wrap gap-1.5 sm:gap-2">{popular.map((s) => <li key={s}><button type="button" onClick={() => submit(s)} className={chip}><TrendingUp size={13} className="text-gold group-hover:text-white" />{s}</button></li>)}</ul>
                  </section>
                )}
                <section className="p-2 sm:p-3">
                  <div className="mb-2 flex items-center justify-between px-1"><h2 className="text-xs font-bold uppercase tracking-wider text-brand">Popular products</h2><Link href="/shop" onClick={onClose} className="group flex items-center gap-1 text-xs font-semibold text-gold-dark">Shop all <ArrowRight size={13} className="transition-transform group-hover:translate-x-1" /></Link></div>
                  {featuredLoading ? <SuggestionSkeleton n={4} /> : featuredItems.length ? (
                    <SuggestionList
                      items={featuredItems}
                      query=""
                      listboxId={listboxId}
                      activeIndex={activeIndex}
                      onHover={setActiveIndex}
                      optionRefs={optionRefs}
                      onPick={onClose}
                    />
                  ) : <p className="px-2 py-4 text-sm text-muted">No popular products available.</p>}
                </section>
              </div>
            ) : (
              <div className="max-h-[60dvh] overflow-y-auto sm:max-h-[65vh]">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-3 py-2 sm:px-4">
                  <h2 className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-brand">
                    {items.length > 0 ? (
                      <>
                        Suggestions for “{term}” ({items.length})
                        {loading && <Loader2 size={11} className="animate-spin text-muted" aria-label="Updating suggestions" />}
                      </>
                    ) : (loading || !ready) ? (
                      <>
                        <Loader2 size={12} className="animate-spin" /> Searching for “{term}”…
                      </>
                    ) : hasError ? "Search unavailable" : <>No matches</>}
                  </h2>
                  {items.length > 0 && !hasError && <button type="button" onClick={() => submit(term)} className="group flex items-center gap-1 text-xs font-semibold text-gold-dark">View all results <ArrowRight size={13} className="transition-transform group-hover:translate-x-1" /></button>}
                </div>
                {items.length > 0 ? (
                  <SuggestionList
                    items={items}
                    query={term}
                    listboxId={listboxId}
                    activeIndex={activeIndex}
                    onHover={setActiveIndex}
                    optionRefs={optionRefs}
                    onPick={() => { remember(term); onClose(); }}
                  />
                ) : loading || !ready ? <SuggestionSkeleton n={5} /> : hasError ? (
                  <div className="px-4 py-10 text-center">
                    <AlertTriangle size={34} className="mx-auto text-amber-500" />
                    <p className="mt-3 text-sm font-medium text-ink">Search is temporarily unavailable. Please try again.</p>
                    <button type="button" onClick={retry} className="btn btn-primary mt-4 !px-4 !py-2 text-xs inline-flex items-center gap-2"><RotateCcw size={14} /> Retry</button>
                  </div>
                ) : (
                  <div className="px-4 py-10 text-center">
                    <Search size={34} className="mx-auto text-brand/30" />
                    <p className="mt-3 text-base font-semibold text-ink">No products found</p>
                    <p className="mt-1.5 text-xs sm:text-sm text-muted max-w-xl mx-auto">Try a different product name, brand, SKU, or category.</p>
                    <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
                      <button type="button" onClick={() => { setQ(""); reset(); inputRef.current?.focus(); }} className="btn btn-outline !px-4 !py-2 text-xs">Clear Search</button>
                      <button type="button" onClick={() => submit(term)} className="btn btn-primary !px-4 !py-2 text-xs" disabled={!term}>Search results</button>
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

function SuggestionSkeleton({ n }: { n: number }) {
  return (
    <ul className="divide-y divide-line">
      {Array.from({ length: n }, (_, i) => (
        <li key={i} className="flex items-center gap-3 px-3 py-2.5 sm:px-4">
          <div className="skeleton h-12 w-12 shrink-0 rounded-md" />
          <div className="min-w-0 flex-1 space-y-2">
            <div className="skeleton h-3 w-3/4 rounded" />
            <div className="skeleton h-3 w-1/3 rounded" />
          </div>
        </li>
      ))}
    </ul>
  );
}

function SuggestionList({
  items,
  query,
  listboxId,
  activeIndex,
  onHover,
  optionRefs,
  onPick,
}: {
  items: SearchSuggestion[];
  query: string;
  listboxId: string;
  activeIndex: number;
  onHover: (idx: number) => void;
  optionRefs: React.MutableRefObject<(HTMLAnchorElement | null)[]>;
  onPick: () => void;
}) {
  return (
    <ul id={listboxId} role="listbox" aria-label="Search suggestions" className="divide-y divide-line">
      {items.map((p, idx) => {
        const active = activeIndex === idx;
        return (
          <li key={p.id} role="option" id={`${listboxId}-opt-${idx}`} aria-selected={active}>
            <Link
              ref={(el) => { optionRefs.current[idx] = el; }}
              href={`/product/${p.slug}`}
              onClick={onPick}
              onMouseEnter={() => onHover(idx)}
              className={`flex items-center gap-3 px-3 py-2.5 transition-colors sm:px-4 ${active ? "bg-brand-50" : "hover:bg-brand-50/60"}`}
            >
              <div className="relative h-12 w-12 shrink-0 overflow-hidden rounded-md bg-brand-50 ring-1 ring-line sm:h-14 sm:w-14">
                <SmartImage src={p.image} alt={p.name || "Product"} sizes="56px" className="object-cover" />
              </div>
              <div className="min-w-0 flex-1">
                <p className="line-clamp-1 text-sm font-medium text-ink">
                  {query ? <HighlightMatch text={p.name || "Unnamed product"} query={query} /> : (p.name || "Unnamed product")}
                </p>
                <p className="mt-0.5 line-clamp-1 text-xs text-muted">
                  {p.sku && (
                    <span>
                      SKU: {query ? <HighlightMatch text={p.sku} query={query} /> : p.sku}
                    </span>
                  )}
                  {p.sku && p.category && " • "}
                  {p.category && (query ? <HighlightMatch text={p.category} query={query} /> : p.category)}
                  {!p.sku && !p.category && (p.brand || "View product")}
                </p>
              </div>
              <div className="shrink-0 text-right">
                <p className="text-sm font-semibold text-brand">{money(p.price)}</p>
                {p.price < p.regular_price && <p className="text-[11px] text-muted line-through">{money(p.regular_price)}</p>}
              </div>
            </Link>
          </li>
        );
      })}
    </ul>
  );
}
