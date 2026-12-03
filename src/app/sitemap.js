// src/app/sitemap.js
import { headers } from "next/headers";
import { normalizePathname, resolveSitemapBaseUrl } from "@/lib/seo";
import { normalizeSlugPathSegment } from "@/lib/slug";
import {
  fetchAllPublishedProductsForSitemap,
  fetchPublicCategoriesForSitemap,
  fetchPublicCollectionsForSitemap,
  fetchPublicPolicySlugsForSitemap,
} from "@/lib/supabase-public";

export const dynamic = "force-dynamic";

const MAX_SITEMAP_URLS = 50000;

function validDate(value) {
  if (!value) return undefined;
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? undefined : d;
}

export default async function sitemap() {
  let headerList = null;
  try {
    headerList = await headers();
  } catch {}

  const baseUrl = resolveSitemapBaseUrl(headerList);
  if (!baseUrl) return [];

  const entries = [];
  const seenUrls = new Set();

  const pushEntry = (path, { lastModified, changeFrequency, priority } = {}) => {
    if (entries.length >= MAX_SITEMAP_URLS) return;
    const normPath = normalizePathname(path);
    const fullUrl = normPath === "/" ? baseUrl : `${baseUrl}${normPath}`;
    if (seenUrls.has(fullUrl)) return;
    seenUrls.add(fullUrl);
    entries.push({
      url: fullUrl,
      ...(lastModified ? { lastModified } : {}),
      ...(changeFrequency ? { changeFrequency } : {}),
      ...(typeof priority === "number" ? { priority } : {}),
    });
  };

  pushEntry("/", { changeFrequency: "daily", priority: 1.0 });
  pushEntry("/shop", { changeFrequency: "daily", priority: 0.9 });
  pushEntry("/categories", { changeFrequency: "weekly", priority: 0.85 });

  const [{ products, activeCategoryIds }, collections, policies] = await Promise.all([
    fetchAllPublishedProductsForSitemap(500, MAX_SITEMAP_URLS - entries.length),
    fetchPublicCollectionsForSitemap(),
    fetchPublicPolicySlugsForSitemap(),
  ]);

  const categories = await fetchPublicCategoriesForSitemap(activeCategoryIds);

  for (const cat of categories) {
    const cleanSlug = normalizeSlugPathSegment(cat.slug);
    if (!cleanSlug) continue;
    pushEntry(`/category/${cleanSlug}`, {
      lastModified: validDate(cat.updated_at || cat.created_at),
      changeFrequency: "weekly",
      priority: 0.85,
    });
  }

  for (const col of collections) {
    const cleanSlug = normalizeSlugPathSegment(col.slug);
    if (!cleanSlug) continue;
    pushEntry(`/collection/${cleanSlug}`, {
      lastModified: validDate(col.updated_at || col.created_at),
      changeFrequency: "weekly",
      priority: 0.75,
    });
  }

  for (const prod of products) {
    const cleanSlug = normalizeSlugPathSegment(prod.slug);
    if (!cleanSlug) continue;
    pushEntry(`/product/${cleanSlug}`, {
      lastModified: validDate(prod.updated_at || prod.created_at),
      changeFrequency: "weekly",
      priority: 0.8,
    });
  }

  for (const pol of policies) {
    pushEntry(`/pages/${pol.slug}`, {
      lastModified: validDate(pol.updated_at),
      changeFrequency: "monthly",
      priority: 0.4,
    });
  }

  return entries;
}
