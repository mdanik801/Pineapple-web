import type { Metadata } from "next";
import Link from "next/link";
import ProductGrid from "@/components/ProductGrid";
import FilterDropdown from "@/components/FilterDropdown";
import SortSelect from "@/components/SortSelect";
import Facet from "@/components/Facet";
import SidebarShell from "@/components/SidebarShell";
import PriceFilter from "@/components/PriceFilter";
import SmartImage from "@/components/SmartImage";
import { getSizes, getCategories, descendantIds, searchCollections, searchProductsUniversal, listProducts } from "@/lib/data";
import { normalizeSearchQuery } from "@/lib/search-utils";
import { normalizeSlugPathSegment } from "@/lib/slug";
import { AlertTriangle, RotateCcw, Search } from "lucide-react";

export const metadata: Metadata = {
  title: "Search Products",
  robots: { index: false, follow: true },
};

type SP = { q?: string; cat?: string; category?: string; avail?: string; min?: string; max?: string; size?: string; sort?: string; page?: string; tab?: string };

const SORTS = [["rel", "Relevance"], ["new", "Date, new to old"], ["price-asc", "Price, low to high"], ["price-desc", "Price, high to low"], ["name", "Name, A–Z"]] as const;

function paginationRange(current: number, total: number): (number | "...")[] {
  if (total <= 7) return Array.from({ length: total }, (_, i) => i + 1);
  const delta = 1;
  const left = Math.max(2, current - delta);
  const right = Math.min(total - 1, current + delta);
  const range: (number | "...")[] = [1];
  if (left > 2) range.push("...");
  for (let i = left; i <= right; i++) range.push(i);
  if (right < total - 1) range.push("...");
  range.push(total);
  return range;
}

export default async function SearchPage({ searchParams }: { searchParams: Promise<SP> }) {
  let sp: SP = {};
  let q = "";
  let tab: "products" | "collections" = "products";
  let pageNum = 1;
  let hasQuery = false;
  let cats: Awaited<ReturnType<typeof getCategories>> = [];
  let sizes: string[] = [];
  let facets = { total: 0, inStock: 0, outStock: 0, byCategory: new Map<string, number>(), maxPrice: 0 };
  let collections: Awaited<ReturnType<typeof searchCollections>> = [];
  let searchError: string | null = null;
  let fatalError = false;
  let products: Awaited<ReturnType<typeof listProducts>>["products"] = [];
  let total = 0;
  let pages = 1;
  let alternatives: typeof products = [];

  const num = (v?: string) => (v && !isNaN(Number(v)) ? Number(v) : undefined);

  try {
    sp = await searchParams;
    q = normalizeSearchQuery(sp.q ?? "");
    tab = sp.tab === "collections" ? "collections" : "products";
    pageNum = Math.max(1, parseInt(sp.page ?? "1", 10) || 1);
    hasQuery = q.length > 0;

    const rawCat = sp.cat || sp.category;
    const avail: "in" | "out" | undefined = sp.avail === "in" ? "in" : sp.avail === "out" ? "out" : undefined;
    const sort = sp.sort === "price-asc" || sp.sort === "price-desc" || sp.sort === "name" || sp.sort === "new" ? sp.sort : undefined;

    const searchOpts = {
      q,
      avail,
      size: sp.size,
      min: num(sp.min),
      max: num(sp.max),
      sort,
      page: pageNum,
      limit: 20,
    };

    try {
      const searchPromise = hasQuery && !rawCat
        ? searchProductsUniversal(searchOpts)
        : Promise.resolve(null);
      let directSearchRes: Awaited<ReturnType<typeof searchProductsUniversal>> | null = null;
      [cats, sizes, collections, directSearchRes] = await Promise.all([
        getCategories().catch(() => []),
        getSizes().catch(() => []),
        hasQuery ? searchCollections(q).catch(() => []) : Promise.resolve([]),
        searchPromise,
      ]);
      if (directSearchRes) {
        products = directSearchRes.products;
        total = directSearchRes.total;
        pages = directSearchRes.pages;
        searchError = directSearchRes.error;
        facets = directSearchRes.facets ?? { total: 0, inStock: 0, outStock: 0, byCategory: new Map<string, number>(), maxPrice: 0 };
      }
    } catch {
      searchError = "Search is temporarily unavailable. Please try again.";
    }

    const cat = rawCat
      ? cats.find((c) => normalizeSlugPathSegment(c.slug) === normalizeSlugPathSegment(rawCat))
      : undefined;

    if (!searchError && hasQuery && rawCat) {
      const res = await searchProductsUniversal({
        ...searchOpts,
        categoryIds: cat ? descendantIds(cats, cat.id) : undefined,
      });
      products = res.products;
      total = res.total;
      pages = res.pages;
      searchError = res.error;
      facets = res.facets ?? { total: 0, inStock: 0, outStock: 0, byCategory: new Map<string, number>(), maxPrice: 0 };
    }

    if (!searchError && hasQuery && products.length === 0) {
      try {
        const alt = await listProducts({ limit: 8, sort: "new" });
        alternatives = (alt.products || []).slice(0, 8);
      } catch {
        alternatives = [];
      }
    }
  } catch {
    fatalError = true;
  }

  if (fatalError) {
    return (
      <div className="content-full w-full min-w-0 py-10">
        <div className="mx-auto max-w-2xl rounded-xl bg-[#f6f8f7] px-5 py-12 text-center">
          <AlertTriangle size={40} className="mx-auto text-amber-500" />
          <p className="mt-4 text-lg font-semibold text-ink">Search is temporarily unavailable. Please try again.</p>
          <div className="mt-6 flex flex-wrap items-center justify-center gap-2">
            <Link href="/search" className="btn btn-primary inline-flex items-center gap-2"><RotateCcw size={15} /> Retry</Link>
            <Link href="/shop" className="btn btn-outline">Browse all products</Link>
          </div>
        </div>
      </div>
    );
  }

  const rawCat = sp.cat || sp.category;
  const cat = rawCat
    ? cats.find((c) => normalizeSlugPathSegment(c.slug) === normalizeSlugPathSegment(rawCat))
    : undefined;
  const avail = sp.avail === "in" || sp.avail === "out" ? sp.avail : undefined;
  const sort = sp.sort === "price-asc" || sp.sort === "price-desc" || sp.sort === "name" || sp.sort === "new" ? sp.sort : undefined;
  const activePage = Math.max(1, Math.min(pageNum, pages));
  const catParam = cat ? cat.slug : sp.cat;
  const base: Record<string, string | undefined> = { q: hasQuery ? q : undefined, cat: catParam, avail, min: sp.min, max: sp.max, size: sp.size, sort: sp.sort };
  const href = (over: Record<string, string | undefined> = {}) => {
    const p = new URLSearchParams();
    for (const [k, v] of Object.entries({ ...base, ...over })) if (v) p.set(k, v);
    const qs = p.toString();
    return `/search${qs ? `?${qs}` : ""}`;
  };
  const clean = Object.fromEntries(Object.entries({ q: hasQuery ? q : undefined, cat: catParam, avail, size: sp.size, sort: sp.sort }).filter(([, v]) => v)) as Record<string, string>;

  const top = cats.filter((c) => !c.parent_id);
  const countFor = (id: string) => descendantIds(cats, id).reduce((s, i) => s + (facets.byCategory.get(i) ?? 0), 0);
  const filtered = !!(cat || avail || sp.size || sp.min || sp.max);
  const link = (active: boolean) => `block py-1.5 text-sm transition-all duration-200 hover:translate-x-1 hover:text-brand ${active ? "font-semibold text-brand" : "text-ink/80"}`;

  return (
    <div className="content-full w-full min-w-0 py-6 sm:py-10">
      <h1 className="fluid-page-title mb-4 text-center font-semibold uppercase tracking-[.12em]">
        {hasQuery ? <>{total} result{total === 1 ? "" : "s"} found for “{q}”</> : "Search our store"}
      </h1>

      <form action="/search" method="get" role="search" className="mx-auto mb-8 flex max-w-xl items-center gap-2 rounded-full border border-line bg-[#f6f8f7] py-1 pl-4 pr-1.5 shadow-2xs focus-within:border-brand focus-within:bg-white focus-within:ring-2 focus-within:ring-brand/10">
        <Search size={17} className="shrink-0 text-brand" aria-hidden="true" />
        <input
          key={q}
          name="q"
          type="search"
          defaultValue={q}
          placeholder="Search by product name, SKU, or category…"
          aria-label="Search products"
          className="w-full min-w-0 bg-transparent py-2 text-sm text-ink outline-none placeholder:text-muted/80"
        />
        {catParam && <input type="hidden" name="cat" value={catParam} />}
        <button type="submit" className="btn btn-primary shrink-0 !rounded-full !px-4 !py-2 text-xs">Search</button>
      </form>

      {!hasQuery ? (
        <div className="mx-auto max-w-3xl rounded-xl bg-[#f6f8f7] px-5 py-12 text-center">
          <p className="text-lg font-semibold text-ink">Search our products</p>
          <p className="mt-2 text-sm text-muted">Enter a product name, partial word, SKU, or category above to find products.</p>
          <div className="mt-6 flex flex-wrap items-center justify-center gap-2">
            <Link href="/shop" className="btn btn-primary">Browse all products</Link>
          </div>
        </div>
      ) : searchError ? (
        <div className="mx-auto max-w-2xl rounded-xl bg-[#f6f8f7] px-5 py-12 text-center">
          <AlertTriangle size={40} className="mx-auto text-amber-500" />
          <p className="mt-4 text-lg font-semibold text-ink">Search is temporarily unavailable. Please try again.</p>
          <div className="mt-6 flex flex-wrap items-center justify-center gap-2">
            <Link href={href()} className="btn btn-primary inline-flex items-center gap-2"><RotateCcw size={15} /> Retry</Link>
            <Link href="/search" className="btn btn-outline">Clear Search</Link>
            <Link href="/shop" className="btn btn-outline">Browse all products</Link>
          </div>
        </div>
      ) : (
        <div className="grid w-full min-w-0 gap-6 sm:gap-8 lg:grid-cols-[clamp(200px,17vw,250px)_minmax(0,1fr)] lg:gap-[clamp(1.25rem,2.4vw,3rem)]">
          <SidebarShell>
            <Facet title="Categories">
              <ul>
                <li><Link href={href({ cat: undefined, page: undefined })} className={link(!cat)}>All categories <span className="text-muted">({facets.total})</span></Link></li>
                {top.map((c) => (
                  <li key={c.id}>
                    <Link href={href({ cat: c.slug, page: undefined })} className={link(cat?.id === c.id)}>{c.name} <span className="text-muted">({countFor(c.id)})</span></Link>
                    {cats.filter((k) => k.parent_id === c.id).length > 0 && (cat?.id === c.id || cats.find((x) => x.id === cat?.parent_id)?.id === c.id) && (
                      <ul className="ml-3 border-l border-line pl-3">
                        {cats.filter((k) => k.parent_id === c.id).map((k) => <li key={k.id}><Link href={href({ cat: k.slug, page: undefined })} className={link(cat?.id === k.id)}>{k.name} <span className="text-muted">({countFor(k.id)})</span></Link></li>)}
                      </ul>
                    )}
                  </li>
                ))}
              </ul>
            </Facet>
            <Facet title="Availability">
              {([["in", "In Stock", facets.inStock], ["out", "Out Of Stock", facets.outStock]] as const).map(([v, label, n]) => (
                <Link key={v} href={href({ avail: avail === v ? undefined : v, page: undefined })} className="flex items-center gap-3 py-1.5 text-sm hover:text-brand">
                  <span className={`grid h-4 w-4 place-items-center border transition-colors ${avail === v ? "border-brand bg-brand text-white" : "border-line"}`}>{avail === v && <svg viewBox="0 0 12 12" className="h-3 w-3"><path d="M2 6.5l2.5 2.5L10 3.5" fill="none" stroke="currentColor" strokeWidth="1.8" /></svg>}</span>
                  {label}({n})
                </Link>
              ))}
            </Facet>
            <Facet title="Price">
              <PriceFilter basePath="/search" params={clean} bound={facets.maxPrice} min={num(sp.min)} max={num(sp.max)} key={`${sp.min}-${sp.max}`} />
            </Facet>
          </SidebarShell>

          <div className="min-w-0">
            <div className="flex gap-8 border-b border-line">
              {([["products", "Products", facets.total], ["collections", "Collections", collections.length]] as const).map(([k, label, n]) => (
                <Link key={k} href={href({ tab: k === "products" ? undefined : k, page: undefined })} className={`-mb-px border-b-2 pb-3 text-lg transition-colors ${tab === k ? "border-brand font-semibold text-ink" : "border-transparent text-muted hover:text-brand"}`}>
                  {label} <span className="text-xs text-muted">{n}</span>
                </Link>
              ))}
            </div>

            {tab === "collections" ? (
              collections.length === 0 ? <p className="py-16 text-center text-muted">No collections found for “{q}”.</p> : (
                <ul className="mt-8 grid grid-cols-2 gap-4 md:grid-cols-3">
                  {collections.map((c) => (
                    <li key={c.id}>
                      <Link href={`/collection/${c.slug}`} className="group block">
                        <div className="relative aspect-[4/5] overflow-hidden bg-brand-50"><SmartImage src={c.image_url} alt={c.name} className="object-cover transition-[scale] duration-[1100ms] ease-[cubic-bezier(.19,1,.22,1)] group-hover:scale-110" /></div>
                        <p className="mt-3 text-center text-sm font-medium tracking-wider group-hover:text-brand">{c.name}</p>
                      </Link>
                    </li>
                  ))}
                </ul>
              )
            ) : (
              <>
                <div className="mt-6 flex flex-wrap items-center gap-3 border-b border-line pb-5">
                  <FilterDropdown label={cat ? cat.name : "Product type"} active={!!cat}>
                    <ul className="max-h-72 space-y-1 overflow-y-auto">
                      {cats.map((c) => <li key={c.id}><Link href={href({ cat: c.slug, page: undefined })} className={`block px-2 py-1.5 text-sm hover:bg-brand-50 hover:text-brand ${c.parent_id ? "pl-5" : "font-semibold"}`}>{c.name} <span className="text-muted">({countFor(c.id)})</span></Link></li>)}
                    </ul>
                  </FilterDropdown>
                  {sizes.length > 0 && (
                    <FilterDropdown label={sp.size ? `Size: ${sp.size}` : "Size"} active={!!sp.size} align="right">
                      <div className="flex max-w-xs flex-wrap gap-2">
                        {sizes.map((s) => <Link key={s} href={href({ size: sp.size === s ? undefined : s, page: undefined })} className={`min-w-11 border px-3 py-1.5 text-center text-sm transition-colors ${sp.size === s ? "border-brand bg-brand text-white" : "border-line hover:border-brand"}`}>{s}</Link>)}
                      </div>
                    </FilterDropdown>
                  )}
                  {filtered && <Link href={href({ cat: undefined, avail: undefined, size: undefined, min: undefined, max: undefined, page: undefined })} className="text-xs font-semibold text-gold-dark underline">Clear all</Link>}
                  <div className="ml-auto"><SortSelect value={sp.sort && sort ? sp.sort : "rel"} options={SORTS.map(([value, label]) => ({ value, label, href: href({ sort: value === "rel" ? undefined : value, page: undefined }) }))} /></div>
                </div>

                <div className="mt-8">
                  {products.length === 0 ? (
                    <div className="py-14 sm:py-20 text-center">
                      <p className="text-2xl font-semibold text-ink">No products found</p>
                      <p className="mt-2 text-sm text-muted max-w-xl mx-auto">We couldn&apos;t find any products matching your search. Try a different product name, brand, SKU or category.</p>
                      <div className="mt-5 flex flex-wrap items-center justify-center gap-2">
                        <Link href="/search" className="btn btn-outline">Clear Search</Link>
                        {filtered && <Link href={href({ cat: undefined, avail: undefined, size: undefined, min: undefined, max: undefined, page: undefined })} className="btn btn-outline">Clear filters</Link>}
                        <Link href="/shop" className="btn btn-primary">Browse all products</Link>
                      </div>
                      {alternatives.length > 0 && (
                        <div className="mt-10 text-left">
                          <p className="mb-4 text-center text-xs font-bold uppercase tracking-wider text-brand">You may also like</p>
                          <ProductGrid products={alternatives} />
                        </div>
                      )}
                    </div>
                  ) : <ProductGrid products={products} />}
                </div>

                {pages > 1 && products.length > 0 && (
                  <nav aria-label="Pagination" className="mt-10 sm:mt-14 flex flex-wrap items-center justify-center gap-1.5 sm:gap-2">
                    {activePage > 1 && (
                      <Link href={href({ page: activePage - 1 === 1 ? undefined : String(activePage - 1) })} className="flex h-9 items-center justify-center border border-line px-2.5 text-xs font-medium text-ink transition-colors hover:border-brand sm:h-10 sm:px-3.5 sm:text-sm" aria-label="Previous page">← Prev</Link>
                    )}
                    {paginationRange(activePage, pages).map((p, idx) =>
                      p === "..." ? (
                        <span key={`dots-${idx}`} className="grid h-9 w-7 place-items-center text-xs text-muted sm:h-10 sm:w-8 sm:text-sm">…</span>
                      ) : (
                        <Link key={p} href={href({ page: p === 1 ? undefined : String(p) })} aria-current={p === activePage ? "page" : undefined} className={`grid h-9 min-w-9 place-items-center border px-2 text-xs font-medium transition-colors sm:h-10 sm:min-w-10 sm:px-3 sm:text-sm ${p === activePage ? "border-brand bg-brand text-white" : "border-line text-ink hover:border-brand"}`}>
                          {p}
                        </Link>
                      )
                    )}
                    {activePage < pages && (
                      <Link href={href({ page: String(activePage + 1) })} className="flex h-9 items-center justify-center border border-line px-2.5 text-xs font-medium text-ink transition-colors hover:border-brand sm:h-10 sm:px-3.5 sm:text-sm" aria-label="Next page">Next →</Link>
                    )}
                  </nav>
                )}
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
