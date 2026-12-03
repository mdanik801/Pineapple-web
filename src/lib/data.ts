import "server-only";
import { unstable_cache } from "next/cache";
import { cache } from "react";
import { db } from "./supabase";
import { effectivePrice, resolveProductDisplayPricing } from "./format";
import { normalizeHeroBanners } from "./hero-banners";
import { normalizeBannerLayoutConfig, type BannerLayoutConfig } from "./banner-layout";
import {
  normalizeSearchQuery,
  tokenizeSearchQuery,
  stripApostrophes,
  compactSkuTerm,
  escapeIlikeTerm,
  quotePostgrestFilterValue,
  logSearchError,
} from "./search-utils";
import { extractExplicitColorValue } from "./color";

const SITE_CONTENT_REVALIDATE = 60;

export type Category = {
  id: string; name: string; slug: string; description: string | null;
  image_url: string | null; parent_id: string | null; display_order: number | null;
  seo_title?: string | null; seo_description?: string | null; seo_keywords?: string | null;
  canonical_url?: string | null; og_title?: string | null; og_description?: string | null;
  og_image?: string | null; image_alt_text?: string | null; noindex?: boolean | null;
  updated_at?: string | null;
};

export type ProductCardData = {
  id: string; name: string; slug: string;
  regular_price: number; sale_price: number | null; price: number;
  image: string | null; image2: string | null;
  category_id: string | null; is_new: boolean; in_stock: boolean;
  stock: number; has_variants: boolean;
  swatches: { color: string; image: string | null; value?: string | null }[];
  brand?: string | null;
  sku?: string | null;
};

export type Variant = {
  id: string; sku: string; size: string | null; color: string | null;
  regular_price: number; sale_price: number | null; price: number;
  image_url: string | null; stock: number;
  color_value?: string | null;
  attributes?: Record<string, unknown> | null;
};

export type BrandData = {
  id: string;
  name: string;
  slug: string | null;
  description: string | null;
  logo_url: string | null;
};

export type PaymentMethod = { gateway_id: string; name: string };

export type HomepageBottomCarouselItem = {
  id: string;
  title: string;
  subtitle: string;
  description: string;
  button_text: string;
  button_url: string;
  image_url: string;
  mobile_image_url: string | null;
  active: true;
  sort_order: number | null;
  layout_config?: BannerLayoutConfig | null;
};

const PRODUCT_COLS =
  "id,name,slug,sku,regular_price,sale_price,category_id,brand_id,featured_image,is_new_arrival,show_first,show_first_order,featured_added_at,created_at,brands(name),product_images(url,is_primary,display_order),product_variants(id,status,color,image_url,sku,size,attribute_summary,regular_price,sale_price,attributes)";

const SEARCH_SUGGESTION_COLS =
  "id,name,slug,sku,regular_price,sale_price,category_id,featured_image,brand_id,brands(name),categories(name),product_images(url,is_primary,display_order),product_variants(status,color,image_url,sku,regular_price,sale_price,attributes)";

type RawProduct = {
  id: string; name: string; slug: string; sku?: string | null;
  regular_price: number; sale_price: number | null;
  category_id: string | null; featured_image: string | null; is_new_arrival: boolean | null;
  show_first?: boolean | null; show_first_order?: number | null;
  created_at?: string | null;
  brand_id?: string | null;
  brands?: { name: string | null } | { name: string | null }[] | null;
  categories?: { name: string | null } | { name: string | null }[] | null;
  product_images?: { url: string; is_primary: boolean | null; display_order: number | null }[];
  product_variants?: { id: string; status: string | null; color?: string | null; image_url?: string | null; sku?: string | null; size?: string | null; attribute_summary?: string | null; regular_price?: number | null; sale_price?: number | null; attributes?: Record<string, unknown> | null; color_code?: string | null; color_hex?: string | null }[];
};

function validProductImage(value: unknown): string | null {
  if (typeof value !== "string" || !value.trim()) return null;
  const image = value.trim();
  if (image.startsWith("/") && !image.startsWith("//")) return image;

  try {
    const url = new URL(image);
    return (url.protocol === "https:" || url.protocol === "http:") ? image : null;
  } catch {
    return null;
  }
}

function pickImages(p: Pick<RawProduct, "featured_image" | "product_images">) {
  const gallery = [...(p.product_images ?? [])]
    .map((image) => ({ ...image, url: validProductImage(image.url) }))
    .filter((image): image is typeof image & { url: string } => !!image.url)
    .sort(
      (a, b) => Number(b.is_primary) - Number(a.is_primary) || (a.display_order ?? 0) - (b.display_order ?? 0),
    );
  const primary = gallery.find((image) => image.is_primary)?.url;
  const featured = validProductImage(p.featured_image);
  return [...new Set([primary, ...gallery.map((image) => image.url), featured].filter((url): url is string => !!url))];
}

function variantColorName(v: { color?: string | null; attributes?: Record<string, unknown> | null } | null | undefined): string | null {
  const direct = typeof v?.color === "string" && v.color.trim() ? v.color.trim() : null;
  if (direct) return direct;
  const attrs = v?.attributes && typeof v.attributes === "object" ? v.attributes : null;
  if (!attrs) return null;
  for (const k of Object.keys(attrs)) {
    if (String(k).toLowerCase() === "color" || String(k).toLowerCase() === "colour") {
      const val = attrs[k];
      if (typeof val === "string" && val.trim()) return val.trim();
    }
  }
  return null;
}

function swatchesOf(p: RawProduct) {
  const seen = new Map<string, { color: string; image: string | null; value: string | null }>();
  for (const v of p.product_variants ?? []) {
    if (v.status !== "active") continue;
    const color = variantColorName(v);
    if (!color) continue;
    const img = validProductImage(v.image_url);
    const value = extractExplicitColorValue(v?.attributes, v?.color_code || v?.color_hex || null);
    const prev = seen.get(color);
    if (!prev) {
      seen.set(color, { color, image: img, value });
    } else {
      // prefer explicit hex/value and image if previously missing
      if (!prev.image && img) prev.image = img;
      if (!prev.value && value) prev.value = value;
      seen.set(color, prev);
    }
  }
  return [...seen.values()];
}

async function stockMap(productIds: string[]) {
  const map = new Map<string, number>();
  if (!productIds.length) return map;
  const { data } = await db.from("inventory").select("product_id,current_stock,reserved_stock").in("product_id", productIds);
  for (const r of data ?? []) {
    map.set(r.product_id, (map.get(r.product_id) ?? 0) + Math.max(0, r.current_stock - r.reserved_stock));
  }
  return map;
}

function brandNameOf(p: RawProduct): string | null {
  const b = p.brands;
  if (!b) return null;
  if (Array.isArray(b)) return b[0]?.name ?? null;
  return b.name ?? null;
}

function categoryNameOf(p: RawProduct): string | null {
  const c = p.categories;
  if (!c) return null;
  if (Array.isArray(c)) return c[0]?.name ?? null;
  return c.name ?? null;
}


function toNum(v: unknown): number | null {
  if (v === null || v === undefined || v === "") return null;
  const n = typeof v === "number" ? v : Number(v);
  return Number.isFinite(n) ? n : null;
}

function resolveDisplayPricing(p: RawProduct): { regular_price: number; sale_price: number | null } {
  return resolveProductDisplayPricing(p);
}

async function toCards(rows: RawProduct[]): Promise<ProductCardData[]> {
  const stock = await stockMap(rows.map((r) => r.id));
  return rows.map((p) => {
    const imgs = pickImages(p);
    const pricing = resolveDisplayPricing(p);
    return {
      id: p.id, name: p.name, slug: p.slug,
      regular_price: pricing.regular_price,
      sale_price: pricing.sale_price,
      price: effectivePrice(pricing.regular_price, pricing.sale_price),
      image: imgs[0] ?? null, image2: imgs[1] ?? null,
      category_id: p.category_id, is_new: !!p.is_new_arrival,
      in_stock: (stock.get(p.id) ?? 0) > 0,
      stock: stock.get(p.id) ?? 0,
      has_variants: (p.product_variants ?? []).some((v) => v.status === "active"),
      swatches: swatchesOf(p),
      brand: brandNameOf(p),
      sku: p.sku ?? null,
    };
  });
}

export const getCategories = unstable_cache(async (): Promise<Category[]> => {
  const { data: catData, error: catError } = await db
    .from("categories")
    .select("id,name,slug,description,image_url,parent_id,display_order,seo_title,seo_description,seo_keywords,canonical_url,og_title,og_description,og_image,image_alt_text,noindex,updated_at")
    .eq("status", "active")
    .order("display_order", { ascending: true, nullsFirst: false })
    .order("name");

  if (catError || !catData) return [];
  const raw = catData as Category[];
  if (!raw.length) return [];

  // Query all category_ids that have at least one eligible published product
  // (status === 'published' AND deleted_at IS NULL)
  const { data: prodData } = await db
    .from("products")
    .select("category_id")
    .eq("status", "published")
    .is("deleted_at", null);

  const eligibleCatIds = new Set<string>();
  if (Array.isArray(prodData)) {
    for (const p of prodData) {
      if (p.category_id) eligibleCatIds.add(String(p.category_id));
    }
  }

  // A subcategory (has parent_id) is visible ONLY if it has at least one eligible published product
  const visibleSubcategoryIds = new Set<string>();
  for (const c of raw) {
    if (c.parent_id && eligibleCatIds.has(String(c.id))) {
      visibleSubcategoryIds.add(String(c.id));
    }
  }

  // A main category (parent_id is null) is visible if:
  // - It has eligible products directly assigned
  // OR
  // - It has at least one visible subcategory containing eligible products
  const visibleMainCategoryIds = new Set<string>();
  for (const c of raw) {
    if (!c.parent_id) {
      const hasDirectProducts = eligibleCatIds.has(String(c.id));
      const hasEligibleSubcategories = raw.some(
        (sub) => String(sub.parent_id) === String(c.id) && visibleSubcategoryIds.has(String(sub.id))
      );
      if (hasDirectProducts || hasEligibleSubcategories) {
        visibleMainCategoryIds.add(String(c.id));
      }
    }
  }

  // Filter raw categories: keep only visible main categories and visible subcategories
  const eligibleCategories = raw.filter((c) => {
    if (c.parent_id) {
      return visibleSubcategoryIds.has(String(c.id));
    }
    return visibleMainCategoryIds.has(String(c.id));
  });

  const parentImageMap = new Map<string, string>();
  for (const c of raw) {
    if (!c.parent_id && c.image_url) {
      parentImageMap.set(String(c.id), c.image_url);
    }
  }

  return eligibleCategories.map((c) => ({
    ...c,
    image_url: c.image_url || (c.parent_id ? parentImageMap.get(String(c.parent_id)) || null : null),
  }));
}, ["site-categories-v5"], { revalidate: SITE_CONTENT_REVALIDATE, tags: ["site-content", "categories", "products"] });

/**
 * Customer-facing navigation categories: returns all active categories configured by Admin.
 * Top-level categories and subcategories are structured into hierarchy by HeaderNav / MobileMenu.
 * Cached and revalidated with site-content.
 */
export const getNavigationCategories = unstable_cache(async (): Promise<Category[]> => {
  return await getCategories();
}, ["site-nav-categories-v5"], { revalidate: SITE_CONTENT_REVALIDATE, tags: ["site-content", "categories", "products"] });

export const getSettings = unstable_cache(async () => {
  const { data } = await db
    .from("business_settings")
    .select("company_name,brand_name,company_logo,company_favicon,website,phone,email,support_phone,support_email,whatsapp,address,office_address,business_hours,currency,currency_symbol,description")
    .order("updated_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  return data;
}, ["site-settings-v2"], { revalidate: SITE_CONTENT_REVALIDATE, tags: ["site-content"] });

export const getBrands = unstable_cache(async (): Promise<BrandData[]> => {
  const { data } = await db
    .from("brands")
    .select("id,name,slug,description,logo_url,status")
    .eq("status", "active")
    .order("name");
  return (data ?? []) as BrandData[];
}, ["site-brands-v1"], { revalidate: SITE_CONTENT_REVALIDATE, tags: ["site-content"] });

export const getPaymentMethods = unstable_cache(async (): Promise<PaymentMethod[]> => {
  const { data } = await db
    .from("payment_gateways_config")
    .select("gateway_id,name,is_enabled")
    .eq("is_enabled", true)
    .order("name");
  return (data ?? []).map(({ gateway_id, name }) => ({ gateway_id, name }));
}, ["site-payment-methods-v1"], { revalidate: SITE_CONTENT_REVALIDATE, tags: ["site-content"] });

export const getSocial = unstable_cache(async () => {
  const { data } = await db.from("website_content").select("content_data").eq("section_key", "social_links").maybeSingle();
  return (data?.content_data ?? {}) as Record<string, string>;
}, ["site-social-links-v1"], { revalidate: SITE_CONTENT_REVALIDATE, tags: ["site-content"] });

export const getPolicies = unstable_cache(async () => {
  const { data } = await db.from("website_content").select("content_data").eq("section_key", "policies").maybeSingle();
  return (data?.content_data ?? {}) as Record<string, string>;
}, ["site-policies-v1"], { revalidate: SITE_CONTENT_REVALIDATE, tags: ["site-content"] });

export const getBanners = unstable_cache(async () => {
  let allowedImageHost: string | undefined;
  try {
    allowedImageHost = new URL(process.env.NEXT_PUBLIC_SUPABASE_URL!).hostname;
  } catch {}

  // Prefer existing homepage_banners table records when available (canonical legacy source), preserving order/schedule/active states.
  try {
    const nowIso = new Date().toISOString();
    const { data: rows, error } = await db
      .from("homepage_banners")
      .select("id,title,subtitle,description,image_url,mobile_image_url,cta_text,cta_link,button_text,button_url,display_order,is_active,start_date,end_date,layout_config")
      .order("display_order", { ascending: true, nullsFirst: false })
      .order("created_at", { ascending: true });
    if (!error && Array.isArray(rows) && rows.length > 0) {
      type BannerRow = {
        id?: unknown; title?: unknown; subtitle?: unknown; description?: unknown;
        image_url?: unknown; mobile_image_url?: unknown; cta_text?: unknown; cta_link?: unknown;
        button_text?: unknown; button_url?: unknown; display_order?: unknown;
        is_active?: unknown; start_date?: unknown; end_date?: unknown; layout_config?: unknown;
      };
      const mapped = (rows as BannerRow[])
        .filter((r) => r && r.is_active !== false)
        .filter((r) => {
          const start = r.start_date ? String(r.start_date) : null;
          const end = r.end_date ? String(r.end_date) : null;
          if (start && start > nowIso) return false;
          if (end && end < nowIso) return false;
          return true;
        })
        .map((r) => ({
          id: r.id,
          title: r.title ?? '',
          subtitle: r.subtitle ?? null,
          description: r.description ?? null,
          image_url: r.image_url ?? null,
          mobile_image_url: r.mobile_image_url ?? null,
          cta_text: r.cta_text ?? r.button_text ?? null,
          cta_link: r.cta_link ?? r.button_url ?? null,
          active: r.is_active !== false,
          display_order: r.display_order ?? null,
          layout_config: r.layout_config ?? null,
        }));
      const normalized = normalizeHeroBanners(mapped, allowedImageHost);
      if (normalized.length > 0) return normalized;
    }
  } catch {}

  // Fallback: website_content.hero_banner (JSON/multi-slide) preserves existing content when table unavailable.
  const { data, error } = await db
    .from("website_content")
    .select("content_data")
    .eq("section_key", "hero_banner")
    .maybeSingle();
  if (error || !data) return [];
  return normalizeHeroBanners(data.content_data, allowedImageHost);
}, ["website-content-hero-banner-v6"], { revalidate: 60, tags: ["hero-banners"] });

function normalizeHomepageBottomCarousel(value: unknown): HomepageBottomCarouselItem[] {
  if (!value || typeof value !== "object" || !Array.isArray((value as { items?: unknown }).items)) return [];

  const items = (value as { items: unknown[] }).items;
  return items
    .map((item, index) => ({ item, index }))
    .filter(({ item }) => !!item && typeof item === "object" && (item as { active?: unknown }).active === true)
    .sort((a, b) => {
      const aOrder = (a.item as { sort_order?: unknown }).sort_order;
      const bOrder = (b.item as { sort_order?: unknown }).sort_order;
      const aValue = typeof aOrder === "number" && Number.isFinite(aOrder) ? aOrder : Number.POSITIVE_INFINITY;
      const bValue = typeof bOrder === "number" && Number.isFinite(bOrder) ? bOrder : Number.POSITIVE_INFINITY;
      return aValue - bValue || a.index - b.index;
    })
    .map(({ item, index }) => {
      const row = item as Record<string, unknown>;
      const text = (field: unknown) => typeof field === "string" ? field : "";
      const order = row.sort_order;
      return {
        id: text(row.id) || `homepage-bottom-${index}`,
        title: text(row.title),
        subtitle: text(row.subtitle),
        description: text(row.description),
        button_text: text(row.button_text),
        button_url: text(row.button_url),
        image_url: text(row.image_url),
        mobile_image_url: typeof row.mobile_image_url === "string" && row.mobile_image_url.trim() ? row.mobile_image_url.trim() : null,
        active: true as const,
        sort_order: typeof order === "number" && Number.isFinite(order) ? order : null,
        layout_config: normalizeBannerLayoutConfig(row.layout_config),
      };
    });
}

export const getHomepageBottomCarousel = unstable_cache(async (): Promise<HomepageBottomCarouselItem[]> => {
  try {
    const { data, error } = await db
      .from("website_content")
      .select("content_data")
      .eq("section_key", "homepage_bottom_carousel")
      .maybeSingle();
    if (error || !data) return [];
    return normalizeHomepageBottomCarousel(data.content_data);
  } catch {
    return [];
  }
}, ["website-content-homepage-bottom-carousel-v1"], {
  revalidate: 60,
  tags: ["homepage-bottom-carousel"],
});


export type SearchResult = {
  products: ProductCardData[];
  total: number;
  pages: number;
  error: string | null;
  query: string;
  unavailable: boolean;
};

export type ListOpts = {
  categoryIds?: string[]; q?: string; sort?: string; min?: number; max?: number;
  size?: string; avail?: "in" | "out"; collectionId?: string; flag?: "new" | "featured" | "trending"; limit?: number; page?: number; excludeId?: string;
};

export async function listProducts(o: ListOpts = {}): Promise<{ products: ProductCardData[]; total: number; pages: number }> {
  const limit = Math.max(1, Math.min(60, o.limit ?? 24));
  const page = Math.max(1, o.page ?? 1);
  const qText = normalizeSearchQuery(o.q);

  let base = db
    .from("products")
    .select(PRODUCT_COLS, { count: "exact" })
    .eq("status", "published")
    .is("deleted_at", null);

  if (o.categoryIds?.length) base = base.in("category_id", o.categoryIds);
  if (qText) {
    const ranked = await fetchRankedSearchProductIds(qText, {
      categoryIds: o.categoryIds,
      collectionId: o.collectionId,
    });
    if (ranked) {
      if (!ranked.ids.length) return { products: [], total: 0, pages: 1 };
      base = base.in("id", ranked.ids);
    } else {
      const esc = escapeIlikeTerm(qText);
      const val = quotePostgrestFilterValue(`%${esc}%`);
      if (esc) base = base.or(`name.ilike.${val},sku.ilike.${val},slug.ilike.${val}`);
    }
  }
  const hasResolvedPriceQuery = o.min != null || o.max != null || o.sort === "price-asc" || o.sort === "price-desc";
  if (o.flag === "new") base = base.eq("is_new_arrival", true);
  if (o.flag === "featured") base = base.eq("is_featured", true);
  if (o.flag === "trending") base = base.eq("is_trending", true);
  if (o.excludeId) base = base.neq("id", o.excludeId);
  if (o.collectionId) base = base.eq("collection_id", o.collectionId);

  try {
    if (o.avail) {
      const s = await inStockSet();
      if (o.avail === "in") {
        if (!s.size) return { products: [], total: 0, pages: 1 };
        base = base.in("id", [...s]);
      } else if (s.size) base = base.not("id", "in", `(${[...s].join(",")})`);
    }
    if (o.size) {
      const { data: vs, error: vsErr } = await db.from("product_variants").select("product_id").eq("size", o.size).eq("status", "active");
      if (vsErr) throw vsErr;
      const ids = [...new Set((vs ?? []).map((v) => v.product_id))];
      if (!ids.length) return { products: [], total: 0, pages: 1 };
      base = base.in("id", ids);
    }
    // "Show First / Default Priority" is additive and separate from is_featured.
    // Pinned active/published products appear first within current listing context; others keep existing sort.
    base = base.order("show_first", { ascending: false, nullsFirst: false })
      .order("show_first_order", { ascending: false, nullsFirst: false });

    const from = (page - 1) * limit;
    if (hasResolvedPriceQuery) {
      // Variable bulk products may have regular_price = 0 on products table while variant rows carry prices.
      // Filter/sort using canonical resolved selling prices so those products remain discoverable and accurately ordered.
      const { data, error } = await base.order("created_at", { ascending: false }).range(0, 999);
      if (error) throw error;
      let matched = (data ?? []) as unknown as RawProduct[];
      if (o.min != null || o.max != null) {
        matched = matched.filter((r) => {
          const price = effectiveSellingPriceNum(r);
          if (o.min != null && price < o.min) return false;
          if (o.max != null && price > o.max) return false;
          return true;
        });
      }
      if (o.sort === "price-asc" || o.sort === "price-desc") {
        const dir = o.sort === "price-asc" ? 1 : -1;
        matched.sort((a, b) => {
          const sfDiff = (b.show_first ? 1 : 0) - (a.show_first ? 1 : 0);
          if (sfDiff !== 0) return sfDiff;
          const sfoDiff = (Number(b.show_first_order) || 0) - (Number(a.show_first_order) || 0);
          if (sfoDiff !== 0) return sfoDiff;
          return (effectiveSellingPriceNum(a) - effectiveSellingPriceNum(b)) * dir;
        });
      }
      const total = matched.length;
      const sliced = matched.slice(from, from + limit);
      return { products: await toCards(sliced), total, pages: Math.max(1, Math.ceil(total / limit)) };
    }

    switch (o.sort) {
      case "name": base = base.order("name", { ascending: true }); break;
      default: base = base.order("created_at", { ascending: false });
    }
    const { data, count, error } = await base.range(from, from + limit - 1);
    if (error) throw error;
    return { products: await toCards((data ?? []) as unknown as RawProduct[]), total: count ?? 0, pages: Math.max(1, Math.ceil((count ?? 0) / limit)) };
  } catch (e) {
    logSearchError("listProducts", e, { q: qText });
    return { products: [], total: 0, pages: 1 };
  }
}

export async function getProductsByIds(ids: string[]) {
  if (!ids.length) return [];
  try {
    const { data, error } = await db.from("products").select(PRODUCT_COLS).in("id", ids).eq("status", "published").is("deleted_at", null);
    if (error) throw error;
    const rows = (data ?? []) as unknown as RawProduct[];
    const showFirstRank = (r: RawProduct) => (r.show_first ? 1 : 0);
    rows.sort((a, b) => showFirstRank(b) - showFirstRank(a) || (Number(b.show_first_order) || 0) - (Number(a.show_first_order) || 0));
    const byId = new Map(rows.map((r) => [r.id, r]));
    return toCards(ids.map((id) => byId.get(id)).filter((r): r is RawProduct => !!r));
  } catch (e) {
    logSearchError("getProductsByIds", e);
    return [];
  }
}

export async function getFeaturedPiecesProducts(limit = 6): Promise<ProductCardData[]> {
  const safeLimit = Math.max(1, Math.min(50, Number(limit) || 6));
  try {
    // Homepage "Featured pieces" (actual DB data):
    // Priority 1 - products manually marked Default Featured by Admin (is_featured) always first,
    //             ordered by most recently added-to-featured (featured_added_at desc, fallback created_at desc).
    // Priority 2 - remaining eligible published/non-deleted products after featured, newest created first.
    // Server-side ordering before limit; no duplicates.
    const base = () => db.from("products")
      .select(PRODUCT_COLS)
      .eq("status", "published")
      .is("deleted_at", null);

    const [featuredRes, restRes] = await Promise.all([
      base()
        .eq("is_featured", true)
        .order("featured_added_at", { ascending: false, nullsFirst: false })
        .order("created_at", { ascending: false })
        .limit(safeLimit),
      base()
        .eq("is_featured", false)
        .order("created_at", { ascending: false })
        .limit(safeLimit),
    ]);

    if (featuredRes.error) throw featuredRes.error;
    if (restRes.error) throw restRes.error;

    const seen = new Set<string>();
    const merged: RawProduct[] = [];
    for (const r of [...((featuredRes.data ?? []) as unknown as RawProduct[]), ...((restRes.data ?? []) as unknown as RawProduct[])]) {
      if (!r?.id || seen.has(r.id)) continue;
      seen.add(r.id);
      merged.push(r);
      if (merged.length >= safeLimit) break;
    }

    const cards = await toCards(merged);
    return cards.slice(0, safeLimit);
  } catch (e) {
    logSearchError("getFeaturedPiecesProducts", e);
    return [];
  }
}

export const getProductDetail = cache(async (slug: string) => {
  try {
    // Note: PRODUCT_COLS already includes brand_id/is_new_arrival/brands(name); avoid duplicate relation aliases.
    const { data: p, error } = await db
      .from("products")
      .select(`${PRODUCT_COLS},description,short_description,seo_title,seo_description,seo_keywords,canonical_url,og_title,og_description,og_image,image_alt_text,noindex,updated_at,categories(id,name,slug,parent_id)`)
      .eq("slug", slug).eq("status", "published").is("deleted_at", null).maybeSingle();
    if (error) throw error;
    if (!p) return null;
    const raw = p as unknown as RawProduct & {
      description: string | null; short_description: string | null;
      seo_title: string | null; seo_description: string | null;
      seo_keywords?: string | null; canonical_url?: string | null;
      og_title?: string | null; og_description?: string | null;
      og_image?: string | null; image_alt_text?: string | null;
      noindex?: boolean | null; updated_at?: string | null;
      brands: { name: string } | { name: string }[] | null;
      categories: { id: string; name: string; slug: string; parent_id?: string | null } | null;
    };
    const [{ data: vars, error: vErr }, { data: inv, error: iErr }] = await Promise.all([
      db.from("product_variants").select("id,sku,size,color,regular_price,sale_price,image_url,attribute_summary,attributes").eq("product_id", raw.id).eq("status", "active").order("created_at"),
      db.from("inventory").select("variant_id,current_stock,reserved_stock").eq("product_id", raw.id),
    ]);
    if (vErr) throw vErr;
    if (iErr) throw iErr;
    const avail = (variantId: string | null) =>
      (inv ?? []).filter((r) => r.variant_id === variantId).reduce((s, r) => s + Math.max(0, (r.current_stock || 0) - (r.reserved_stock || 0)), 0);
    type RawVariantRow = {
      id: string;
      sku: string;
      size: string | null;
      color: string | null;
      regular_price: number | string;
      sale_price: number | string | null;
      image_url: string | null;
      attribute_summary?: string | null;
      attributes?: Record<string, unknown> | null;
      color_code?: string | null;
      color_hex?: string | null;
    };
    const displayPricing = resolveDisplayPricing({
      ...raw,
      product_variants: (vars ?? []) as RawProduct["product_variants"],
    });
    const variants: Variant[] = ((vars ?? []) as RawVariantRow[]).map((v) => {
      const colorName = variantColorName(v) || v.color || null;
      const colorValue = extractExplicitColorValue(v?.attributes, v?.color_code || v?.color_hex || null);
      const hasVariantPrice = (toNum(v.regular_price) ?? 0) > 0 || (toNum(v.sale_price) ?? 0) > 0;
      const vPricing = hasVariantPrice
        ? resolveProductDisplayPricing({ regular_price: v.regular_price, sale_price: v.sale_price })
        : displayPricing;
      return {
        id: v.id, sku: v.sku, size: v.size, color: colorName,
        regular_price: vPricing.regular_price, sale_price: vPricing.sale_price,
        price: effectivePrice(vPricing.regular_price, vPricing.sale_price),
        image_url: validProductImage(v.image_url), stock: avail(v.id),
        color_value: colorValue,
        attributes: (v?.attributes && typeof v.attributes === "object") ? v.attributes : null,
      };
    });
    const baseStock = avail(null);
    const brandObj = raw.brands;
    const brand = Array.isArray(brandObj) ? (brandObj[0]?.name ?? null) : (brandObj?.name ?? null);
    return {
      id: raw.id, name: raw.name, slug: raw.slug, sku: raw.sku || "",
      description: raw.description, short_description: raw.short_description,
      seo_title: raw.seo_title, seo_description: raw.seo_description,
      seo_keywords: raw.seo_keywords ?? null,
      canonical_url: raw.canonical_url ?? null,
      og_title: raw.og_title ?? null,
      og_description: raw.og_description ?? null,
      og_image: validProductImage(raw.og_image),
      image_alt_text: raw.image_alt_text ?? null,
      noindex: raw.noindex === true,
      updated_at: raw.updated_at ?? null,
      regular_price: displayPricing.regular_price,
      sale_price: displayPricing.sale_price,
      price: effectivePrice(displayPricing.regular_price, displayPricing.sale_price),
      images: pickImages(raw), brand: brandNameOf(raw) ?? brand, category: raw.categories,
      variants, stock: variants.length ? variants.reduce((s, v) => s + v.stock, 0) : baseStock,
      baseStock,
    };
  } catch (e) {
    logSearchError("getProductDetail", e, { slug });
    return null;
  }
});
export const getShippingZones = unstable_cache(async () => {
  try {
    const { data, error } = await db.from("shipping_zones").select("name,rate,estimated_days,free_shipping_threshold").eq("is_active", true).order("rate");
    if (error) throw error;
    const seen = new Set<string>();
    return (data ?? [])
      .filter((z) => (seen.has(z.name) ? false : (seen.add(z.name), true)))
      .map((z) => ({
        name: z.name as string, rate: Number(z.rate), estimated_days: z.estimated_days as string | null,
        free_shipping_threshold: z.free_shipping_threshold == null ? null : Number(z.free_shipping_threshold),
      }));
  } catch (e) {
    logSearchError("getShippingZones", e);
    return [];
  }
}, ["site-shipping-zones-v1"], { revalidate: SITE_CONTENT_REVALIDATE, tags: ["site-content"] });

/** Category + all descendants ids */
export function descendantIds(all: Category[], id: string): string[] {
  const out = [id];
  for (const c of all) if (c.parent_id === id) out.push(...descendantIds(all, c.id));
  return out;
}

export const getSizes = unstable_cache(async (): Promise<string[]> => {
  try {
    const { data, error } = await db.from("product_variants").select("size").eq("status", "active").not("size", "is", null);
    if (error) throw error;
    const uniq = [...new Set((data ?? []).map((r) => String(r.size)).filter(Boolean))];
    const order = ["XXS", "XS", "S", "M", "L", "XL", "XXL", "XXXL", "3XL"];
    return uniq.sort((a, b) => {
      const na = parseFloat(a), nb = parseFloat(b);
      if (!isNaN(na) && !isNaN(nb)) return na - nb;
      const ia = order.indexOf(a.toUpperCase()), ib = order.indexOf(b.toUpperCase());
      return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib) || a.localeCompare(b);
    });
  } catch (e) {
    logSearchError("getSizes", e);
    return [];
  }
}, ["site-sizes-v1"], { revalidate: SITE_CONTENT_REVALIDATE, tags: ["site-content"] });

/** Most common meaningful words across published product names — used as "popular search terms". */
export const getPopularTerms = unstable_cache(async (): Promise<string[]> => {
  try {
    const { data, error } = await db.from("products").select("name").eq("status", "published").is("deleted_at", null).limit(300);
    if (error) throw error;
    const stop = new Set(["with", "and", "for", "the", "fit", "men", "mens", "women", "womens", "years", "pack", "set", "new", "from"]);
    const count = new Map<string, number>();
    for (const row of (data ?? []) as { name?: string | null }[]) {
      const name = String(row.name || "");
      for (const w of new Set(name.toLowerCase().replace(/[^a-z0-9\s]/g, " ").split(/\s+/))) {
        if (w.length >= 4 && !stop.has(w)) count.set(w, (count.get(w) ?? 0) + 1);
      }
    }
    return [...count].filter(([, n]) => n >= 2).sort((a, b) => b[1] - a[1]).slice(0, 6).map(([w]) => w);
  } catch (e) {
    logSearchError("getPopularTerms", e);
    return [];
  }
}, ["site-popular-terms-v1"], { revalidate: SITE_CONTENT_REVALIDATE, tags: ["site-content"] });

/** ids of products that currently have sellable stock */
export const inStockSet = unstable_cache(async (): Promise<Set<string>> => {
  try {
    const { data, error } = await db.from("inventory").select("product_id,current_stock,reserved_stock").limit(5000);
    if (error) throw error;
    const sum = new Map<string, number>();
    for (const r of (data ?? []) as { product_id: string; current_stock: number; reserved_stock: number }[]) {
      sum.set(r.product_id, (sum.get(r.product_id) ?? 0) + Math.max(0, (r.current_stock || 0) - (r.reserved_stock || 0)));
    }
    return new Set([...sum].filter(([, n]) => n > 0).map(([id]) => id));
  } catch (e) {
    logSearchError("inStockSet", e);
    return new Set();
  }
}, ["site-instock-set-v2"], { revalidate: SITE_CONTENT_REVALIDATE, tags: ["site-content", "products"] });

// --- Fast search suggestions (lightweight, DB-filtered, bounded) -------------
export type SearchSuggestion = {
  id: string; name: string; slug: string; sku: string | null; brand: string | null;
  category: string | null; image: string | null; regular_price: number; sale_price: number | null; price: number;
};

function toSuggestionCards(rows: RawProduct[]): SearchSuggestion[] {
  return rows.map((p) => {
    const imgs = pickImages(p);
    const pricing = resolveDisplayPricing(p);
    return {
      id: p.id,
      name: p.name,
      slug: p.slug,
      sku: p.sku ?? null,
      brand: brandNameOf(p),
      category: categoryNameOf(p),
      image: imgs[0] ?? null,
      regular_price: pricing.regular_price,
      sale_price: pricing.sale_price,
      price: effectivePrice(pricing.regular_price, pricing.sale_price),
    };
  });
}

type FastSuggestionRow = {
  id?: string | null;
  name?: string | null;
  slug?: string | null;
  sku?: string | null;
  brand?: string | null;
  category?: string | null;
  image?: string | null;
  regular_price?: number | string | null;
  sale_price?: number | string | null;
  price?: number | string | null;
};

function mapFastSuggestionRow(r: FastSuggestionRow): SearchSuggestion {
  const pricing = resolveProductDisplayPricing({
    regular_price: r.regular_price ?? r.price ?? 0,
    sale_price: r.sale_price,
  });
  const canonicalPrice = effectivePrice(pricing.regular_price, pricing.sale_price);
  const computed = r.price == null ? canonicalPrice : Number(r.price);
  const price = canonicalPrice > 0
    ? canonicalPrice
    : (Number.isFinite(computed) && computed > 0 ? computed : 0);
  return {
    id: String(r.id),
    name: String(r.name || "Unnamed product"),
    slug: String(r.slug),
    sku: r.sku ?? null,
    brand: r.brand ?? null,
    category: r.category ?? null,
    image: validProductImage(r.image),
    regular_price: pricing.regular_price,
    sale_price: pricing.sale_price,
    price,
  };
}

async function fetchFastSearchSuggestions(
  query: string,
  limit: number,
  categoryIds?: string[],
): Promise<SearchSuggestion[] | null> {
  try {
    const { data, error } = await db.rpc("search_product_suggestions_fast", {
      p_query: query,
      p_category_ids: categoryIds?.length ? categoryIds : null,
      p_limit: limit,
    });
    if (error || !Array.isArray(data)) {
      if (error) logSearchError("rpc.search_product_suggestions_fast", error, { query });
      return null;
    }
    return (data as FastSuggestionRow[])
      .filter((r) => Boolean(r?.id && r?.slug))
      .map(mapFastSuggestionRow);
  } catch (e) {
    logSearchError("rpc.search_product_suggestions_fast.exception", e, { query });
    return null;
  }
}

async function fetchRankedSearchProductIds(
  query: string,
  opts: { categoryIds?: string[]; collectionId?: string; limit?: number } = {},
): Promise<{ ids: string[]; scores: Map<string, number> } | null> {
  try {
    const { data, error } = await db.rpc("search_active_products", {
      p_query: query,
      p_category_ids: opts.categoryIds?.length ? opts.categoryIds : null,
      p_collection_id: opts.collectionId || null,
      p_limit: opts.limit ?? null,
    });
    if (error || !Array.isArray(data)) {
      if (error) logSearchError("rpc.search_active_products", error, { query });
      return null;
    }
    const ids: string[] = [];
    const scores = new Map<string, number>();
    for (const row of data as { id?: string; relevance_score?: number }[]) {
      if (row?.id && !scores.has(row.id)) {
        ids.push(row.id);
        scores.set(row.id, Number(row.relevance_score) || 0);
      }
    }
    return { ids, scores };
  } catch (e) {
    logSearchError("rpc.search_active_products.exception", e, { query });
    return null;
  }
}

async function fetchProductsOrderedByIds(ids: string[], selectCols: string): Promise<RawProduct[]> {
  if (!ids.length) return [];
  const chunks: string[][] = [];
  for (let i = 0; i < ids.length; i += 200) {
    chunks.push(ids.slice(i, i + 200));
  }
  const results = await Promise.all(
    chunks.map((chunk) =>
      db
        .from("products")
        .select(selectCols)
        .eq("status", "published")
        .is("deleted_at", null)
        .in("id", chunk),
    ),
  );
  const byId = new Map<string, RawProduct>();
  for (const res of results) {
    if (res.error) throw res.error;
    for (const r of (res.data ?? []) as unknown as RawProduct[]) {
      if (r?.id) byId.set(r.id, r);
    }
  }
  return ids.map((id) => byId.get(id)).filter((r): r is RawProduct => !!r);
}

async function hydrateZeroPricedSuggestions(items: SearchSuggestion[]): Promise<SearchSuggestion[]> {
  const missingIds = items.filter((i) => !(Number(i.price) > 0)).map((i) => i.id);
  if (!missingIds.length) return items;
  try {
    const { data } = await db
      .from("product_variants")
      .select("product_id,regular_price,sale_price,status")
      .in("product_id", missingIds);
    const byProd = new Map<string, { regular_price?: number | null; sale_price?: number | null; status?: string | null }[]>();
    for (const v of (data ?? []) as { product_id: string; regular_price?: number | null; sale_price?: number | null; status?: string | null }[]) {
      const list = byProd.get(v.product_id) ?? [];
      list.push(v);
      byProd.set(v.product_id, list);
    }
    return items.map((item) => {
      if (Number(item.price) > 0) return item;
      const pricing = resolveProductDisplayPricing({
        regular_price: item.regular_price,
        sale_price: item.sale_price,
        product_variants: byProd.get(item.id) ?? [],
      });
      return {
        ...item,
        regular_price: pricing.regular_price,
        sale_price: pricing.sale_price,
        price: effectivePrice(pricing.regular_price, pricing.sale_price),
      };
    });
  } catch {
    return items;
  }
}

const searchSuggestionsCached = unstable_cache(
  async (query: string, limit: number, categoryIdsKey: string): Promise<SearchSuggestion[]> => {
    const normalizedQuery = normalizeSearchQuery(query);
    if (!normalizedQuery) return [];
    const safeLimit = Math.max(1, Math.min(12, limit || 8));
    const categoryIds = categoryIdsKey ? categoryIdsKey.split(",").filter(Boolean) : undefined;

    // Single-round-trip RPC path: returns ranked active suggestions with thumbnail & pricing directly
    const fast = await fetchFastSearchSuggestions(normalizedQuery, safeLimit, categoryIds);
    if (fast !== null) return await hydrateZeroPricedSuggestions(fast.slice(0, safeLimit));

    // Secondary RPC + ID hydration path
    const ranked = await fetchRankedSearchProductIds(normalizedQuery, {
      categoryIds,
      limit: safeLimit,
    });
    if (ranked) {
      if (!ranked.ids.length) return [];
      const rows = await fetchProductsOrderedByIds(ranked.ids, SEARCH_SUGGESTION_COLS);
      return toSuggestionCards(rows.slice(0, safeLimit));
    }

    // Fallback path when RPC is unavailable: use unified context & candidate matcher
    const tokens = tokenizeSearchQuery(normalizedQuery);
    const effectiveTokens = (tokens.length ? tokens : [normalizedQuery.toLowerCase()]).slice(0, 6);
    const candidates = await fetchSearchCandidatesFallback(normalizedQuery, effectiveTokens, categoryIds);
    return toSuggestionCards(candidates.slice(0, safeLimit));
  },
  ["search-suggestions-v6"],
  { revalidate: 30, tags: ["site-content", "products"] },
);

const SERVER_SUGGESTION_MAX_ENTRIES = 400;
const SERVER_SUGGESTION_FRESH_MS = 20_000;
const SERVER_SUGGESTION_STALE_MS = 60_000;

type ServerSuggestionCacheEntry = {
  items: SearchSuggestion[];
  fetchedAt: number;
  revalidating?: boolean;
};

const SERVER_SUGGESTION_MEM_CACHE = new Map<string, ServerSuggestionCacheEntry>();

export function clearServerSearchCache() {
  SERVER_SUGGESTION_MEM_CACHE.clear();
}

function writeServerSuggestionMemCache(key: string, items: SearchSuggestion[]) {
  if (SERVER_SUGGESTION_MEM_CACHE.has(key)) SERVER_SUGGESTION_MEM_CACHE.delete(key);
  SERVER_SUGGESTION_MEM_CACHE.set(key, { items, fetchedAt: Date.now(), revalidating: false });
  while (SERVER_SUGGESTION_MEM_CACHE.size > SERVER_SUGGESTION_MAX_ENTRIES) {
    const oldest = SERVER_SUGGESTION_MEM_CACHE.keys().next().value;
    if (!oldest) break;
    SERVER_SUGGESTION_MEM_CACHE.delete(oldest);
  }
}

export async function searchSuggestions(opts: {
  q: string; limit?: number; categoryIds?: string[];
}): Promise<SearchResult & { suggestions: SearchSuggestion[] }> {
  const query = normalizeSearchQuery(opts.q);
  const limit = Math.max(1, Math.min(12, opts.limit ?? 8));
  const categoryIdsKey = (opts.categoryIds ?? []).filter(Boolean).sort().join(",");
  if (!query) return { products: [], total: 0, pages: 1, error: null, query, unavailable: false, suggestions: [] };

  const memKey = `${query.toLowerCase()}|${limit}|${categoryIdsKey}`;
  const now = Date.now();
  const cached = SERVER_SUGGESTION_MEM_CACHE.get(memKey);

  if (cached) {
    const age = now - cached.fetchedAt;
    if (age < SERVER_SUGGESTION_FRESH_MS) {
      return { products: [], total: cached.items.length, pages: 1, error: null, query, unavailable: false, suggestions: cached.items };
    }
    if (age < SERVER_SUGGESTION_STALE_MS) {
      if (!cached.revalidating) {
        cached.revalidating = true;
        void searchSuggestionsCached(query.toLowerCase(), limit, categoryIdsKey)
          .then((fresh) => { writeServerSuggestionMemCache(memKey, fresh); })
          .catch(() => { cached.revalidating = false; });
      }
      return { products: [], total: cached.items.length, pages: 1, error: null, query, unavailable: false, suggestions: cached.items };
    }
    SERVER_SUGGESTION_MEM_CACHE.delete(memKey);
  }

  try {
    const suggestions = await searchSuggestionsCached(query.toLowerCase(), limit, categoryIdsKey);
    writeServerSuggestionMemCache(memKey, suggestions);
    return { products: [], total: suggestions.length, pages: 1, error: null, query, unavailable: false, suggestions };
  } catch (e) {
    logSearchError("searchSuggestions", e, { query });
    return { products: [], total: 0, pages: 1, error: "Search is temporarily unavailable. Please try again.", query, unavailable: true, suggestions: [] };
  }
}

export const getSearchBootstrapProducts = unstable_cache(
  async (limit = 48): Promise<SearchSuggestion[]> => {
    const safeLimit = Math.max(1, Math.min(60, Number(limit) || 48));
    try {
      const { data, error } = await db.rpc("search_bootstrap_products_fast", { p_limit: safeLimit });
      if (!error && Array.isArray(data)) {
        const mapped = (data as FastSuggestionRow[])
          .filter((r) => Boolean(r?.id && r?.slug))
          .map(mapFastSuggestionRow);
        return await hydrateZeroPricedSuggestions(mapped);
      }
    } catch (e) {
      logSearchError("getSearchBootstrapProducts.rpc", e);
    }
    try {
      const { data, error } = await db
        .from("products")
        .select(SEARCH_SUGGESTION_COLS)
        .eq("status", "published")
        .is("deleted_at", null)
        .order("show_first", { ascending: false, nullsFirst: false })
        .order("is_featured", { ascending: false, nullsFirst: false })
        .order("created_at", { ascending: false })
        .limit(safeLimit);
      if (error || !Array.isArray(data)) return [];
      return toSuggestionCards(data as unknown as RawProduct[]);
    } catch {
      return [];
    }
  },
  ["search-bootstrap-v2"],
  { revalidate: 30, tags: ["site-content", "products"] },
);

export const getPopularSuggestedProducts = unstable_cache(
  async (limit = 8): Promise<ProductCardData[]> => {
    const safeLimit = Math.max(1, Math.min(12, Number(limit) || 8));
    try {
      const f = await listProducts({ flag: "featured", limit: safeLimit });
      if (f.products.length) return f.products.slice(0, safeLimit);
      const recent = await listProducts({ limit: safeLimit, sort: "new" });
      return (recent.products || []).slice(0, safeLimit);
    } catch {
      return [];
    }
  },
  ["search-popular-products-v2"],
  { revalidate: 30, tags: ["site-content", "products"] },
);

// --- Universal Search -------------------------------------------------------

function isUuidLike(s: string) { return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s); }

type SearchCtx = {
  brandIdsByToken: Map<string, Set<string>>;
  catIdsByToken: Map<string, Set<string>>;
  catNameById: Map<string, string>;
  variantProductIdsByToken: Map<string, Set<string>>;
  brandNameById: Map<string, string>;
};

function uniqStrings(values: (string | null | undefined)[]) {
  return [...new Set(values.filter((v): v is string => typeof v === "string" && v.length > 0))];
}

async function resolveSearchContext(tokens: string[]): Promise<SearchCtx> {
  const brandIdsByToken = new Map<string, Set<string>>();
  const catIdsByToken = new Map<string, Set<string>>();
  const variantProductIdsByToken = new Map<string, Set<string>>();
  const catNameById = new Map<string, string>();
  const brandNameById = new Map<string, string>();

  const add = (map: Map<string, Set<string>>, token: string, values: string[]) => {
    const set = map.get(token) ?? new Set<string>();
    for (const v of values) if (v) set.add(v);
    map.set(token, set);
  };

  let allActiveCats: Category[] = [];
  try {
    allActiveCats = await getCategories();
  } catch {
    allActiveCats = [];
  }

  // Build full ancestor path names for every active category (so "Men's Fashion" matches child "Slim Fit Jeans")
  const catById = new Map(allActiveCats.map((c) => [c.id, c]));
  for (const c of allActiveCats) {
    const names: string[] = [];
    let cur: Category | undefined = c;
    let depth = 0;
    while (cur && depth < 6) {
      names.push(cur.name);
      cur = cur.parent_id ? catById.get(cur.parent_id) : undefined;
      depth++;
    }
    catNameById.set(c.id, names.join(" "));
  }

  await Promise.all(tokens.map(async (token) => {
    const esc = escapeIlikeTerm(token);
    if (!esc) return;
    const tokNoApos = stripApostrophes(token.toLowerCase());
    const tokCompact = compactSkuTerm(token.toLowerCase());

    // Match active categories & expand to all descendant category IDs
    const matchedCatIds: string[] = [];
    for (const c of allActiveCats) {
      const cname = c.name.toLowerCase();
      if (cname.includes(token.toLowerCase()) || (tokNoApos && stripApostrophes(cname).includes(tokNoApos))) {
        matchedCatIds.push(...descendantIds(allActiveCats, c.id));
      }
    }
    if (matchedCatIds.length) add(catIdsByToken, token, uniqStrings(matchedCatIds));

    try {
      const [brandsRes, variantsRes] = await Promise.all([
        db.from("brands").select("id,name").eq("status", "active").ilike("name", `%${esc}%`).limit(60),
        db.from("product_variants").select("product_id,sku").eq("status", "active").ilike("sku", `%${esc}%`).limit(250),
      ]);
      if (!brandsRes.error) {
        const rows = (brandsRes.data ?? []) as { id?: string | null; name?: string | null }[];
        add(brandIdsByToken, token, uniqStrings(rows.map((b) => b.id)));
        for (const b of rows) if (b?.id && b?.name) brandNameById.set(String(b.id), String(b.name));
      }
      if (!variantsRes.error) {
        add(variantProductIdsByToken, token, uniqStrings(((variantsRes.data ?? []) as { product_id?: string | null }[]).map((v) => v.product_id)));
      } else if (tokCompact && tokCompact !== token.toLowerCase()) {
        const vCompactRes = await db.from("product_variants").select("product_id").eq("status", "active").ilike("sku", `%${escapeIlikeTerm(tokCompact)}%`).limit(120);
        if (!vCompactRes.error) add(variantProductIdsByToken, token, uniqStrings(((vCompactRes.data ?? []) as { product_id?: string | null }[]).map((v) => v.product_id)));
      }
    } catch (e) {
      logSearchError("resolveSearchContext.token", e, { token });
    }
  }));

  return { brandIdsByToken, catIdsByToken, catNameById, variantProductIdsByToken, brandNameById };
}

function productHay(row: RawProduct, ctx: SearchCtx) {
  const brand = brandNameOf(row) || (row.brand_id ? ctx.brandNameById.get(row.brand_id) : "") || "";
  const catName = (row.category_id && ctx.catNameById.get(row.category_id)) || categoryNameOf(row) || "";
  const vtxt = (row.product_variants ?? [])
    .filter((v) => v.status === "active")
    .map((v) => String(v.sku || ""))
    .join(" ");
  const raw = [row.name || "", row.slug || "", row.sku || "", brand, catName, vtxt].join(" ").toLowerCase();
  return `${raw} ${stripApostrophes(raw)} ${compactSkuTerm(row.sku || "")} ${compactSkuTerm(vtxt)}`;
}

function tokenMatchesRow(row: RawProduct, token: string, hay: string, ctx: SearchCtx) {
  const t = token.toLowerCase();
  if (!t) return true;
  if (hay.includes(t)) return true;
  const noApos = stripApostrophes(t);
  if (noApos && hay.includes(noApos)) return true;
  const compact = compactSkuTerm(t);
  if (compact && hay.includes(compact)) return true;
  const bset = ctx.brandIdsByToken.get(token);
  if (bset && row.brand_id && bset.has(row.brand_id)) return true;
  const cset = ctx.catIdsByToken.get(token);
  if (cset && row.category_id && cset.has(row.category_id)) return true;
  const vset = ctx.variantProductIdsByToken.get(token);
  if (vset && vset.has(row.id)) return true;
  return false;
}

function scoreSearchHit(row: RawProduct, tokens: string[], ctx: SearchCtx) {
  const name = (row.name || "").toLowerCase();
  const sku = (row.sku || "").toLowerCase();
  const brand = (brandNameOf(row) || (row.brand_id ? ctx.brandNameById.get(row.brand_id) : "") || "").toLowerCase();
  const catName = ((row.category_id && ctx.catNameById.get(row.category_id)) || categoryNameOf(row) || "").toLowerCase();
  const vtxt = (row.product_variants ?? [])
    .filter((v) => v.status === "active")
    .map((v) => String(v.sku || ""))
    .join(" ")
    .toLowerCase();
  let score = 0;
  for (const tRaw of tokens) {
    const t = tRaw.toLowerCase();
    if (!t) continue;
    if (name === t) score += 140; else if (name.startsWith(t)) score += 90; else if (name.includes(t)) score += 55;
    if (sku === t) score += 160; else if (sku.startsWith(t)) score += 110; else if (sku.includes(t)) score += 80;
    if (brand === t) score += 80; else if (brand.startsWith(t)) score += 55; else if (brand.includes(t)) score += 35;
    if (catName === t) score += 80; else if (catName.startsWith(t)) score += 55; else if (catName.includes(t)) score += 35;
    if (vtxt === t) score += 70; else if (vtxt.startsWith(t)) score += 45; else if (vtxt.includes(t)) score += 25;
  }
  return score;
}

async function fetchSearchCandidatesFallback(
  normalizedQuery: string,
  tokens: string[],
  categoryIds?: string[],
  collectionId?: string,
): Promise<RawProduct[]> {
  const effectiveTokens = tokens.slice(0, 6);
  const ctx = await resolveSearchContext(effectiveTokens);
  const base = () => {
    let q = db.from("products").select(PRODUCT_COLS).eq("status", "published").is("deleted_at", null);
    if (categoryIds?.length) q = q.in("category_id", categoryIds);
    if (collectionId) q = q.eq("collection_id", collectionId);
    return q;
  };

  const queries: Promise<{ data: unknown[] | null; error: unknown }>[] = [];
  const perQueryLimit = 250;

  for (const token of effectiveTokens) {
    const esc = escapeIlikeTerm(token);
    if (!esc) continue;
    const val = quotePostgrestFilterValue(`%${esc}%`);
    queries.push(Promise.resolve(base().or(`name.ilike.${val},sku.ilike.${val},slug.ilike.${val}`).limit(perQueryLimit)));
  }

  const escFull = escapeIlikeTerm(normalizedQuery);
  if (escFull) {
    const valFull = quotePostgrestFilterValue(`%${escFull}%`);
    queries.push(Promise.resolve(base().or(`name.ilike.${valFull},sku.ilike.${valFull},slug.ilike.${valFull}`).limit(perQueryLimit)));
  }

  const allBrandIds = uniqStrings([...ctx.brandIdsByToken.values()].flatMap((s) => [...s]));
  const allCatIds = uniqStrings([...ctx.catIdsByToken.values()].flatMap((s) => [...s]));
  const allVariantProductIds = uniqStrings([...ctx.variantProductIdsByToken.values()].flatMap((s) => [...s]));
  if (allBrandIds.length) queries.push(Promise.resolve(base().in("brand_id", allBrandIds.slice(0, 100)).limit(perQueryLimit)));
  if (allCatIds.length) queries.push(Promise.resolve(base().in("category_id", allCatIds.slice(0, 100)).limit(perQueryLimit)));
  if (allVariantProductIds.length) queries.push(Promise.resolve(base().in("id", allVariantProductIds.slice(0, 150)).limit(perQueryLimit)));
  if (isUuidLike(normalizedQuery)) queries.push(Promise.resolve(base().eq("id", normalizedQuery).limit(5)));

  const settled = await Promise.allSettled(queries);
  const rows: RawProduct[] = [];
  const seen = new Set<string>();
  let hadSuccess = false;
  let lastErr: unknown = null;
  for (const s of settled) {
    if (s.status !== "fulfilled") { lastErr = s.reason; continue; }
    const { data, error } = s.value || {};
    if (error) { lastErr = error; continue; }
    hadSuccess = true;
    for (const r of (data ?? []) as unknown as RawProduct[]) {
      if (!r?.id || seen.has(r.id)) continue;
      seen.add(r.id);
      rows.push(r);
    }
  }
  if (!hadSuccess && lastErr) throw lastErr;

  const matched = rows.filter((row) => {
    const hay = productHay(row, ctx);
    return effectiveTokens.every((t) => tokenMatchesRow(row, t, hay, ctx));
  });

  return matched
    .map((r) => ({ r, score: scoreSearchHit(r, effectiveTokens, ctx) }))
    .sort((a, b) => b.score - a.score || (a.r.name || "").localeCompare(b.r.name || ""))
    .map((x) => x.r);
}

const fetchSearchCandidatesCached = unstable_cache(
  async (query: string, tokensKey: string, categoryKey: string, collectionId: string) => {
    const normalizedQuery = normalizeSearchQuery(query);
    const tokens = tokensKey ? tokensKey.split("\u0001").filter(Boolean) : [];
    const categoryIds = categoryKey ? categoryKey.split(",").filter(Boolean) : undefined;
    const colId = collectionId || undefined;
    if (!normalizedQuery || !tokens.length) return [] as RawProduct[];

    // Primary path: unified indexed PostgreSQL RPC (accurate across full catalog without arbitrary 60-item cap)
    const ranked = await fetchRankedSearchProductIds(normalizedQuery, {
      categoryIds,
      collectionId: colId,
    });
    if (ranked) {
      if (!ranked.ids.length) return [] as RawProduct[];
      return await fetchProductsOrderedByIds(ranked.ids, PRODUCT_COLS);
    }

    return await fetchSearchCandidatesFallback(normalizedQuery, tokens, categoryIds, colId);
  },
  ["search-universal-v3"],
  { revalidate: 30, tags: ["site-content", "products"] },
);

const fetchSearchCandidates = cache(async (query: string, tokensKey: string, categoryKey: string, collectionId: string) => {
  return await fetchSearchCandidatesCached(query.toLowerCase(), tokensKey, categoryKey, collectionId);
});

export type SearchFacetResult = {
  total: number;
  inStock: number;
  outStock: number;
  byCategory: Map<string, number>;
  maxPrice: number;
};

function effectiveSellingPriceNum(r: RawProduct): number {
  const p = resolveDisplayPricing(r);
  return effectivePrice(p.regular_price, p.sale_price);
}

function matchesSearchCandidateFilters(r: RawProduct, opts: { categoryIds?: string[]; avail?: "in" | "out"; min?: number; max?: number; size?: string }, stock: Set<string>, ignore?: { category?: boolean; avail?: boolean; price?: boolean }) {
  if (!ignore?.category && opts.categoryIds?.length) {
    if (!r.category_id || !opts.categoryIds.includes(r.category_id)) return false;
  }
  if (opts.size) {
    const want = opts.size.toLowerCase();
    if (!(r.product_variants ?? []).some((v) => v.status === "active" && (v.size || "").toLowerCase() === want)) return false;
  }
  if (!ignore?.avail && opts.avail) {
    const inStock = stock.has(r.id);
    if (opts.avail === "in" ? !inStock : inStock) return false;
  }
  if (!ignore?.price) {
    const price = effectiveSellingPriceNum(r);
    if (opts.min != null && price < opts.min) return false;
    if (opts.max != null && price > opts.max) return false;
  }
  return true;
}

function computeSearchFacets(candidates: RawProduct[], opts: { categoryIds?: string[]; avail?: "in" | "out"; min?: number; max?: number; size?: string }, stock: Set<string>): SearchFacetResult {
  const byCategory = new Map<string, number>();
  let inStockCount = 0;
  let outStockCount = 0;
  let maxPrice = 0;
  let totalForQuery = 0;

  for (const r of candidates) {
    if (matchesSearchCandidateFilters(r, opts, stock, { category: true })) {
      totalForQuery++;
      if (r.category_id) byCategory.set(r.category_id, (byCategory.get(r.category_id) ?? 0) + 1);
    }
    if (matchesSearchCandidateFilters(r, opts, stock, { avail: true })) {
      if (stock.has(r.id)) inStockCount++; else outStockCount++;
    }
    if (matchesSearchCandidateFilters(r, opts, stock, { price: true })) {
      const p = effectiveSellingPriceNum(r);
      if (p > maxPrice) maxPrice = p;
    }
  }

  return { total: totalForQuery, inStock: inStockCount, outStock: outStockCount, byCategory, maxPrice: Math.ceil(Math.max(0, maxPrice)) };
}

export async function searchProductsUniversal(opts: {
  q: string; categoryIds?: string[]; avail?: "in" | "out"; min?: number; max?: number; size?: string;
  sort?: string; limit?: number; page?: number; collectionId?: string;
}): Promise<SearchResult & { facets: SearchFacetResult }> {
  const query = normalizeSearchQuery(opts.q);
  const limit = Math.max(1, Math.min(40, opts.limit ?? 20));
  const page = Math.max(1, opts.page ?? 1);
  const emptyFacets: SearchFacetResult = { total: 0, inStock: 0, outStock: 0, byCategory: new Map<string, number>(), maxPrice: 0 };
  if (!query) return { products: [], total: 0, pages: 1, error: null, query, unavailable: false, facets: emptyFacets };
  try {
    const tokens = tokenizeSearchQuery(query);
    const effectiveTokens = tokens.length ? tokens : [query.toLowerCase()];
    if (!effectiveTokens.length) return { products: [], total: 0, pages: 1, error: null, query, unavailable: false, facets: emptyFacets };

    const [baseCandidates, stockRaw] = await Promise.all([
      fetchSearchCandidates(
        query,
        effectiveTokens.join("\u0001"),
        "",
        opts.collectionId || "",
      ),
      inStockSet(),
    ]);

    const stock = stockRaw instanceof Set ? stockRaw : new Set<string>(Array.isArray(stockRaw) ? (stockRaw as string[]) : []);
    const facets = computeSearchFacets(baseCandidates, opts, stock);

    const candidates = baseCandidates.filter((r) => matchesSearchCandidateFilters(r, opts, stock));

    if (opts.sort === "price-asc") {
      candidates.sort((a, b) => effectiveSellingPriceNum(a) - effectiveSellingPriceNum(b));
    } else if (opts.sort === "price-desc") {
      candidates.sort((a, b) => effectiveSellingPriceNum(b) - effectiveSellingPriceNum(a));
    } else if (opts.sort === "name") {
      candidates.sort((a, b) => (a.name || "").localeCompare(b.name || ""));
    } else if (opts.sort === "new") {
      candidates.sort((a, b) => (Date.parse(b.created_at || "") || 0) - (Date.parse(a.created_at || "") || 0));
    }
    // Default ("rel"): preserve exact relevance ranking from fetchSearchCandidates

    const total = candidates.length;
    const pages = Math.max(1, Math.ceil(total / limit));
    const safePage = Math.min(page, pages);
    const from = (safePage - 1) * limit;
    const pageRows = candidates.slice(from, from + limit);
    const products = await toCards(pageRows);
    return { products, total, pages, error: null, query, unavailable: false, facets };
  } catch (e) {
    logSearchError("searchProductsUniversal", e, { query });
    return { products: [], total: 0, pages: 1, error: "Search is temporarily unavailable. Please try again.", query, unavailable: true, facets: emptyFacets };
  }
}

/** Facet counts for a search term (respects other applicable filters except the facet dimension being counted where applicable). */
export async function searchFacets(term: string, opts: { categoryIds?: string[]; avail?: "in" | "out"; min?: number; max?: number; size?: string } = {}): Promise<SearchFacetResult> {
  const q = normalizeSearchQuery(term);
  const empty: SearchFacetResult = { total: 0, inStock: 0, outStock: 0, byCategory: new Map<string, number>(), maxPrice: 0 };
  if (!q) return empty;
  try {
    const tokens = tokenizeSearchQuery(q);
    const effectiveTokens = (tokens.length ? tokens : [q.toLowerCase()]).slice(0, 6);
    const candidates = await fetchSearchCandidates(q, effectiveTokens.join("\u0001"), "", "");
    const stockRaw = await inStockSet();
    const stock = stockRaw instanceof Set ? stockRaw : new Set<string>(Array.isArray(stockRaw) ? (stockRaw as string[]) : []);
    return computeSearchFacets(candidates, opts, stock);
  } catch (e) {
    logSearchError("searchFacets", e, { q });
    return empty;
  }
}

export type CollectionLite = {
  id: string; name: string; slug: string; description: string | null; image_url: string | null;
  seo_title?: string | null; seo_description?: string | null; seo_keywords?: string | null;
  canonical_url?: string | null; og_title?: string | null; og_description?: string | null;
  og_image?: string | null; image_alt_text?: string | null; noindex?: boolean | null;
  updated_at?: string | null;
};

const searchCollectionsCached = unstable_cache(
  async (q: string): Promise<CollectionLite[]> => {
    const t = escapeIlikeTerm(q);
    if (!t) return [];
    const { data, error } = await db.from("collections").select("id,name,slug,description,image_url")
      .eq("status", "active").ilike("name", `%${t}%`).order("name").limit(60);
    if (error) throw error;
    return (data ?? []) as CollectionLite[];
  },
  ["search-collections-v1"],
  { revalidate: 30, tags: ["site-content"] },
);

export async function searchCollections(term: string): Promise<CollectionLite[]> {
  const q = normalizeSearchQuery(term);
  if (!q) return [];
  try {
    return await searchCollectionsCached(q.toLowerCase());
  } catch (e) {
    logSearchError("searchCollections", e, { q });
    return [];
  }
}

export async function getCollection(slug: string): Promise<CollectionLite | null> {
  try {
    const { data, error } = await db
      .from("collections")
      .select("id,name,slug,description,image_url,seo_title,seo_description,seo_keywords,canonical_url,og_title,og_description,og_image,image_alt_text,noindex,updated_at")
      .eq("slug", slug)
      .eq("status", "active")
      .maybeSingle();
    if (error) throw error;
    return (data as CollectionLite) ?? null;
  } catch (e) {
    logSearchError("getCollection", e, { slug });
    return null;
  }
}


export const getHomepageBottomCategories = unstable_cache(async (): Promise<Category[]> => {
  // Primary: category-record selection (Admin > Categories > "Show in Bottom Category", max 2)
  try {
    const { data, error } = await db
      .from("categories")
      .select("id,name,slug,description,image_url,parent_id,display_order,show_in_bottom_category,status")
      .eq("show_in_bottom_category", true)
      .eq("status", "active")
      .order("display_order", { ascending: true, nullsFirst: false })
      .order("name")
      .limit(2);
    if (!error && Array.isArray(data) && data.length > 0) {
      const eligible = await getCategories();
      const eligibleIds = new Set(eligible.map((c) => String(c.id)));
      return (data as (Category & { show_in_bottom_category?: boolean; status?: string })[])
        .map(({ show_in_bottom_category: _s, status: _st, ...cat }) => cat as Category)
        .filter((c) => !!c && typeof c.slug === "string" && c.slug.trim().length > 0 && eligibleIds.has(String(c.id)))
        .slice(0, 2);
    }
  } catch {}

  // Compatibility fallback: legacy website_content selection (read-only) if category flags not yet set/migrated
  try {
    const { data: cfg } = await db
      .from("website_content")
      .select("content_data")
      .eq("section_key", "homepage_bottom_categories")
      .maybeSingle();
    const content = (cfg?.content_data as Record<string, unknown> | null) || null;
    const ids = [content?.category_id_1, content?.category_id_2]
      .filter((v): v is string => typeof v === "string" && v.trim().length > 0)
      .map((v) => v.trim());
    if (ids.length === 0) return [];
    const eligible = await getCategories();
    const eligibleIds = new Set(eligible.map((c) => String(c.id)));
    const { data: legacy } = await db
      .from("categories")
      .select("id,name,slug,description,image_url,parent_id,display_order")
      .in("id", ids)
      .eq("status", "active");
    const byId = new Map(((legacy ?? []) as Category[]).map((c) => [String(c.id), c]));
    return ids
      .filter((id) => eligibleIds.has(id))
      .map((id) => byId.get(id))
      .filter((c): c is Category => !!c && typeof c.slug === "string" && c.slug.trim().length > 0)
      .slice(0, 2);
  } catch {
    return [];
  }
}, ["homepage-bottom-categories-v3"], {
  revalidate: SITE_CONTENT_REVALIDATE,
  tags: ["homepage-bottom-categories", "site-content", "homepage-cms"],
});
