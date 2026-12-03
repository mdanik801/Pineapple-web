// src/lib/seo.js
// Technical SEO helpers, safe URL/canonical resolvers, and Schema.org JSON-LD builders.

const FALLBACK_BRAND = "Pineapple";
const FALLBACK_DESCRIPTION =
  "Leading export-quality modest fashion and garments manufacturer in Bangladesh since 1992.";

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "::1", "[::1]", "0.0.0.0"]);

export function getBrandName(settings) {
  const name = settings?.brand_name?.trim() || settings?.company_name?.trim();
  return name || FALLBACK_BRAND;
}

export function getDefaultDescription(settings) {
  const desc = settings?.description?.trim();
  return desc || FALLBACK_DESCRIPTION;
}

/** @returns {string | null} */
export function getSiteUrl() {
  const runtimeEnv = process.env;
  const raw = String(
    runtimeEnv["NEXT_PUBLIC_SITE_URL"] || runtimeEnv["SITE_URL"] || ""
  ).trim();
  if (!raw) return null;
  try {
    const parsed = new URL(raw.startsWith("http") ? raw : `https://${raw}`);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return null;
    if (LOCAL_HOSTS.has(parsed.hostname.toLowerCase())) return null;
    return parsed.origin;
  } catch {
    return null;
  }
}

/**
 * Resolves origin for runtime endpoints like /sitemap.xml and /manifest.webmanifest
 * without polluting canonical HTML metadata with localhost URLs.
 * @param {Headers | null} [headerList]
 * @returns {string | null}
 */
export function resolveSitemapBaseUrl(headerList = null) {
  const configured = getSiteUrl();
  if (configured) return configured;

  const vercelProd = String(process.env.VERCEL_PROJECT_PRODUCTION_URL || "").trim();
  if (vercelProd) {
    try {
      const u = new URL(vercelProd.startsWith("http") ? vercelProd : `https://${vercelProd}`);
      if (!LOCAL_HOSTS.has(u.hostname.toLowerCase())) return u.origin;
    } catch {}
  }

  const vercelPreview = String(process.env.VERCEL_URL || "").trim();
  if (vercelPreview) {
    try {
      const u = new URL(vercelPreview.startsWith("http") ? vercelPreview : `https://${vercelPreview}`);
      if (!LOCAL_HOSTS.has(u.hostname.toLowerCase())) return u.origin;
    } catch {}
  }

  if (headerList && typeof headerList.get === "function") {
    const rawHost = (headerList.get("x-forwarded-host") || headerList.get("host") || "")
      .split(",")[0]
      .trim();
    const rawProto = (headerList.get("x-forwarded-proto") || "http")
      .split(",")[0]
      .trim()
      .toLowerCase();
    const proto = rawProto === "https" ? "https" : "http";
    if (rawHost) {
      try {
        return new URL(`${proto}://${rawHost}`).origin;
      } catch {}
    }
  }

  return null;
}

export function getGoogleVerificationCode() {
  const runtimeEnv = process.env;
  const code = String(
    runtimeEnv["NEXT_PUBLIC_GOOGLE_SITE_VERIFICATION"] ||
      runtimeEnv["GOOGLE_SITE_VERIFICATION"] ||
      ""
  ).trim();
  return code || null;
}

export function normalizePathname(pathname = "/") {
  const raw = String(pathname || "/").trim();
  if (!raw || raw === "/") return "/";
  const cleaned = `/${raw.replace(/^\/+/, "").replace(/\/+$/, "")}`;
  return cleaned.replace(/\/{2,}/g, "/");
}

/**
 * @param {string} pathname
 * @param {string | null | undefined} [customCanonical]
 * @returns {string | null}
 */
export function buildCanonicalUrl(pathname, customCanonical = null) {
  const siteUrl = getSiteUrl();
  if (!siteUrl) return null;

  const custom = String(customCanonical || "").trim();
  if (custom) {
    if (custom.startsWith("/")) {
      try {
        return new URL(normalizePathname(custom), siteUrl).toString();
      } catch {}
    } else {
      try {
        const parsed = new URL(custom);
        if (
          (parsed.protocol === "https:" || parsed.protocol === "http:") &&
          !LOCAL_HOSTS.has(parsed.hostname.toLowerCase())
        ) {
          return parsed.toString();
        }
      } catch {}
    }
  }

  try {
    const path = normalizePathname(pathname);
    return path === "/" ? siteUrl : new URL(path, siteUrl).toString();
  } catch {
    return null;
  }
}

export function cleanMetaText(value, maxLength = 160) {
  if (typeof value !== "string") return "";
  const plain = value
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!plain) return "";
  if (plain.length <= maxLength) return plain;
  const sliced = plain.slice(0, maxLength - 1);
  const lastSpace = sliced.lastIndexOf(" ");
  return `${(lastSpace > maxLength * 0.6 ? sliced.slice(0, lastSpace) : sliced).trim()}…`;
}

/**
 * @param {string | string[] | null | undefined} rawKeywords
 * @param {(string | null | undefined)[]} [extraKeywords]
 * @returns {string[]}
 */
export function parseKeywords(rawKeywords, extraKeywords = []) {
  const fromRaw =
    typeof rawKeywords === "string"
      ? rawKeywords
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean)
      : Array.isArray(rawKeywords)
      ? rawKeywords.map((s) => String(s || "").trim()).filter(Boolean)
      : [];

  const merged = [];
  const seen = new Set();
  for (const kw of [...fromRaw, ...extraKeywords]) {
    const clean = String(kw || "").trim();
    const key = clean.toLowerCase();
    if (!clean || seen.has(key)) continue;
    seen.add(key);
    merged.push(clean);
    if (merged.length >= 12) break;
  }
  return merged;
}

export function isValidHttpUrl(value) {
  if (typeof value !== "string" || !value.trim()) return false;
  try {
    const parsed = new URL(value.trim());
    return parsed.protocol === "https:" || parsed.protocol === "http:";
  } catch {
    return false;
  }
}

/**
 * @param {(string | null | undefined)[]} [candidates]
 * @param {string} [alt]
 * @returns {{ url: string, alt: string }[]}
 */
export function resolveOgImages(candidates = [], alt = FALLBACK_BRAND) {
  const siteUrl = getSiteUrl();
  const seen = new Set();
  const out = [];

  for (const raw of candidates) {
    const url = String(raw || "").trim();
    if (!url || seen.has(url)) continue;

    let resolved = null;
    if (isValidHttpUrl(url)) {
      resolved = url;
    } else if (url.startsWith("/") && !url.startsWith("//") && siteUrl) {
      resolved = new URL(url, siteUrl).toString();
    }
    if (!resolved) continue;

    // Prefer raster formats (PNG/JPG/WebP/AVIF) for social crawlers when SVG isn't the only asset
    if (resolved.toLowerCase().split("?")[0].endsWith(".svg")) continue;

    seen.add(resolved);
    out.push({ url: resolved, alt });
  }

  return out;
}

/**
 * @param {{ brandName?: string | null, description?: string | null, logoUrl?: string | null, siteUrl?: string | null }} opts
 */
export function buildOrganizationJsonLd({ brandName, description, logoUrl, siteUrl }) {
  /** @type {Record<string, unknown>} */
  const org = {
    "@context": "https://schema.org",
    "@type": "Organization",
    name: brandName || FALLBACK_BRAND,
  };
  if (siteUrl) org.url = siteUrl;
  if (description) org.description = description;
  if (isValidHttpUrl(logoUrl)) org.logo = logoUrl;
  return org;
}

/**
 * @param {{ brandName?: string | null, description?: string | null, siteUrl?: string | null }} opts
 */
export function buildWebSiteJsonLd({ brandName, description, siteUrl }) {
  /** @type {Record<string, unknown>} */
  const site = {
    "@context": "https://schema.org",
    "@type": "WebSite",
    name: brandName || FALLBACK_BRAND,
  };
  if (description) site.description = description;
  if (siteUrl) {
    site.url = siteUrl;
    site.potentialAction = {
      "@type": "SearchAction",
      target: {
        "@type": "EntryPoint",
        urlTemplate: `${siteUrl}/search?q={search_term_string}`,
      },
      "query-input": "required name=search_term_string",
    };
  }
  return site;
}

/**
 * @param {{ name: string, path?: string | null }[]} [items]
 * @param {string | null | undefined} [baseUrl]
 */
export function buildBreadcrumbJsonLd(items = [], baseUrl = null) {
  const cleanItems = (items || []).filter((it) => it && it.name);
  if (!cleanItems.length) return null;

  return {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: cleanItems.map((it, idx) => {
      /** @type {Record<string, unknown>} */
      const entry = {
        "@type": "ListItem",
        position: idx + 1,
        name: it.name,
      };
      if (it.path && baseUrl) {
        entry.item = it.path === "/" ? baseUrl : new URL(normalizePathname(it.path), baseUrl).toString();
      }
      return entry;
    }),
  };
}

/**
 * @param {{ product: any, brandName?: string | null, currency?: string | null, canonicalUrl?: string | null }} opts
 */
export function buildProductJsonLd({ product, brandName, currency = "BDT", canonicalUrl }) {
  if (!product) return null;
  const images = (product.images || []).filter((/** @type {unknown} */ img) => isValidHttpUrl(img));
  const description = cleanMetaText(
    product.seo_description || product.short_description || product.description || product.name,
    300
  );

  /** @type {Record<string, unknown>} */
  const offers = {
    "@type": "Offer",
    priceCurrency: currency || "BDT",
    price: Number(product.price || 0).toFixed(2).replace(/\.00$/, ""),
    availability:
      Number(product.stock || 0) > 0
        ? "https://schema.org/InStock"
        : "https://schema.org/OutOfStock",
    itemCondition: "https://schema.org/NewCondition",
  };
  if (canonicalUrl) offers.url = canonicalUrl;

  /** @type {Record<string, unknown>} */
  const schema = {
    "@context": "https://schema.org",
    "@type": "Product",
    name: product.name,
    description,
    offers,
  };

  if (images.length > 0) schema.image = images;
  if (product.sku && String(product.sku).trim()) schema.sku = String(product.sku).trim();
  if (product.brand || brandName) {
    schema.brand = {
      "@type": "Brand",
      name: product.brand || brandName,
    };
  }
  if (product.category?.name) schema.category = product.category.name;
  if (canonicalUrl) schema.url = canonicalUrl;

  return schema;
}

/**
 * @param {{ name: string, description?: string | null, url?: string | null, itemUrls?: { name: string, url: string }[] }} opts
 */
export function buildCollectionPageJsonLd({ name, description, url, itemUrls = [] }) {
  if (!name) return null;
  /** @type {Record<string, unknown>} */
  const schema = {
    "@context": "https://schema.org",
    "@type": "CollectionPage",
    name,
  };
  if (description) schema.description = description;
  if (url) schema.url = url;
  if (Array.isArray(itemUrls) && itemUrls.length > 0) {
    schema.mainEntity = {
      "@type": "ItemList",
      itemListElement: itemUrls.slice(0, 24).map((it, idx) => ({
        "@type": "ListItem",
        position: idx + 1,
        url: it.url,
        name: it.name,
      })),
    };
  }
  return schema;
}
