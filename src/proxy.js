// src/proxy.js
// Handles DB-driven seo_redirects (301/302), genuine HTTP 404 status on missing/inactive
// product & category URLs (preventing streaming soft-404s), private-route X-Robots-Tag headers,
// and legacy /products/:slug compatibility without touching static assets or APIs.
import { NextResponse } from "next/server";

const CACHE_TTL_MS = 60_000;
let cachedRedirects = new Map();
let redirectsExpiresAt = 0;

let cachedProductSlugs = new Set();
let productsExpiresAt = 0;

let cachedCategorySlugs = new Set();
let categoriesExpiresAt = 0;

const PRIVATE_PREFIXES = [
  "/admin",
  "/dashboard",
  "/account",
  "/checkout",
  "/cart",
  "/wishlist",
  "/login",
  "/register",
  "/track-order",
  "/order-success",
];

function normalizePath(path) {
  if (!path || path === "/") return "/";
  const clean = `/${String(path).replace(/^\/+/, "").replace(/\/+$/, "")}`;
  return clean.replace(/\/{2,}/g, "/");
}

function getSupabasePublicConfig() {
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
  const publicKey =
    process.env.NEXT_PUBLIC_ANON_KEY?.trim() ||
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY?.trim() ||
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY?.trim();
  if (!supabaseUrl || !publicKey) return null;
  return { base: supabaseUrl.replace(/\/+$/, ""), key: publicKey };
}

async function fetchPublicRest(endpoint, timeoutMs = 800) {
  const cfg = getSupabasePublicConfig();
  if (!cfg) return null;
  const res = await fetch(`${cfg.base}/rest/v1/${endpoint}`, {
    headers: {
      apikey: cfg.key,
      Authorization: `Bearer ${cfg.key}`,
    },
    cache: "no-store",
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) return null;
  return await res.json();
}

async function getActiveRedirectsMap() {
  const now = Date.now();
  if (now < redirectsExpiresAt) return cachedRedirects;

  try {
    const rows = await fetchPublicRest(
      "seo_redirects?select=source_path,destination_path,status_code&is_active=eq.true&limit=1000"
    );
    if (Array.isArray(rows)) {
      const nextMap = new Map();
      for (const row of rows) {
        const src = normalizePath(row?.source_path);
        const dst = String(row?.destination_path || "").trim();
        const code = Number(row?.status_code) === 302 ? 302 : 301;
        if (!src || !dst || normalizePath(dst) === src) continue;
        nextMap.set(src.toLowerCase(), { destination: dst, statusCode: code });
      }
      cachedRedirects = nextMap;
      redirectsExpiresAt = now + CACHE_TTL_MS;
    }
  } catch {
    redirectsExpiresAt = now + 10_000;
  }

  return cachedRedirects;
}

async function productExists(slug) {
  const clean = decodeURIComponent(String(slug || "").trim());
  if (!clean) return false;

  const now = Date.now();
  if (now >= productsExpiresAt) {
    try {
      const rows = await fetchPublicRest(
        "products?select=slug&status=eq.published&deleted_at=is.null&limit=5000"
      );
      if (Array.isArray(rows)) {
        cachedProductSlugs = new Set(
          rows.map((r) => String(r?.slug || "").trim()).filter(Boolean)
        );
        productsExpiresAt = now + CACHE_TTL_MS;
      }
    } catch {
      return true; // Fail open on transient network issue
    }
  }

  if (cachedProductSlugs.has(clean)) return true;

  // Live check on cache miss (handles newly published products immediately without false 404s)
  try {
    const rows = await fetchPublicRest(
      `products?select=id&slug=eq.${encodeURIComponent(clean)}&status=eq.published&deleted_at=is.null&limit=1`
    );
    if (!Array.isArray(rows)) return true;
    if (rows.length > 0) {
      cachedProductSlugs.add(clean);
      return true;
    }
    return false;
  } catch {
    return true;
  }
}

async function categoryExists(slug) {
  const clean = decodeURIComponent(String(slug || "").trim()).toLowerCase();
  if (!clean) return false;

  const now = Date.now();
  if (now >= categoriesExpiresAt) {
    try {
      const rows = await fetchPublicRest(
        "categories?select=slug&status=eq.active&limit=1000"
      );
      if (Array.isArray(rows)) {
        cachedCategorySlugs = new Set(
          rows.map((r) => String(r?.slug || "").trim().toLowerCase()).filter(Boolean)
        );
        categoriesExpiresAt = now + CACHE_TTL_MS;
      }
    } catch {
      return true;
    }
  }

  if (cachedCategorySlugs.has(clean)) return true;

  try {
    const rows = await fetchPublicRest(
      `categories?select=id,slug&status=eq.active&limit=1000`
    );
    if (!Array.isArray(rows)) return true;
    cachedCategorySlugs = new Set(
      rows.map((r) => String(r?.slug || "").trim().toLowerCase()).filter(Boolean)
    );
    categoriesExpiresAt = now + CACHE_TTL_MS;
    return cachedCategorySlugs.has(clean);
  } catch {
    return true;
  }
}

export async function proxy(request) {
  const { pathname } = request.nextUrl;
  const normalized = normalizePath(pathname);
  const lower = normalized.toLowerCase();

  // 1. Apply active DB-configured 301/302 SEO redirects
  const redirectsMap = await getActiveRedirectsMap();
  const rule = redirectsMap.get(lower);
  if (rule) {
    try {
      const target = rule.destination.startsWith("http")
        ? new URL(rule.destination)
        : new URL(rule.destination.startsWith("/") ? rule.destination : `/${rule.destination}`, request.url);
      if (target.pathname !== pathname || target.origin !== request.nextUrl.origin) {
        return NextResponse.redirect(target, rule.statusCode);
      }
    } catch {}
  }

  // 2. Graceful fallback for legacy /products/<slug> URLs when not overridden above
  if (lower.startsWith("/products/") && normalized.length > "/products/".length) {
    const slug = normalized.slice("/products/".length);
    if (slug && !slug.includes("/")) {
      const target = new URL(`/product/${slug}`, request.url);
      target.search = request.nextUrl.search;
      return NextResponse.redirect(target, 301);
    }
  }

  // 3. Enforce true HTTP 404 before Suspense streaming on non-existent/inactive document requests
  const isRscPrefetch =
    request.headers.has("rsc") || request.headers.has("next-router-prefetch");
  if (request.method === "GET" && !isRscPrefetch) {
    if (lower.startsWith("/product/") && normalized.length > "/product/".length) {
      const slug = normalized.slice("/product/".length);
      if (slug && !slug.includes("/") && !(await productExists(slug))) {
        return NextResponse.rewrite(new URL("/__not-found__", request.url));
      }
    } else if (lower.startsWith("/category/") && normalized.length > "/category/".length) {
      const slug = normalized.slice("/category/".length);
      if (slug && !slug.includes("/") && !(await categoryExists(slug))) {
        return NextResponse.rewrite(new URL("/__not-found__", request.url));
      }
    }
  }

  // 4. Enforce HTTP-level noindex headers on private/transactional routes
  const response = NextResponse.next();
  if (PRIVATE_PREFIXES.some((prefix) => lower === prefix || lower.startsWith(`${prefix}/`))) {
    response.headers.set("X-Robots-Tag", "noindex, nofollow, noarchive");
  }
  return response;
}

export const config = {
  matcher: [
    "/((?!api|_next/static|_next/image|robots\\.txt|sitemap\\.xml|manifest\\.webmanifest|icon\\.png|favicon\\.ico|placeholder\\.svg|.*\\.(?:png|jpg|jpeg|webp|avif|svg|gif|ico|css|js|map|woff2?)$).*)",
  ],
};
