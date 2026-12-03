// src/lib/supabase-public.js
// Read-only public Supabase client (anon/publishable key only — strictly respects RLS).
import { createClient } from "@supabase/supabase-js";

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
const publicKey =
  process.env.NEXT_PUBLIC_ANON_KEY?.trim() ||
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY?.trim() ||
  process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY?.trim();

export function getPublicSupabaseClient() {
  if (!supabaseUrl || !publicKey) return null;
  return createClient(supabaseUrl, publicKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

export async function getPublicBrandingSettings() {
  const client = getPublicSupabaseClient();
  if (!client) return null;
  try {
    const { data, error } = await client
      .from("business_settings")
      .select("company_name,brand_name,company_logo,company_favicon,description,updated_at")
      .order("updated_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (error) return null;
    return data || null;
  } catch {
    return null;
  }
}

export async function fetchAllPublishedProductsForSitemap(batchSize = 500, maxUrls = 49000) {
  const client = getPublicSupabaseClient();
  if (!client) return { products: [], activeCategoryIds: new Set() };

  const products = [];
  const activeCategoryIds = new Set();
  let offset = 0;

  while (products.length < maxUrls) {
    const { data, error } = await client
      .from("products")
      .select("slug,category_id,noindex,updated_at,created_at")
      .eq("status", "published")
      .is("deleted_at", null)
      .order("updated_at", { ascending: false, nullsFirst: false })
      .range(offset, offset + batchSize - 1);

    if (error || !Array.isArray(data) || data.length === 0) break;

    for (const row of data) {
      if (row.category_id) activeCategoryIds.add(String(row.category_id));
      if (row.noindex === true) continue;
      if (typeof row.slug !== "string" || !row.slug.trim()) continue;
      products.push(row);
      if (products.length >= maxUrls) break;
    }

    if (data.length < batchSize) break;
    offset += batchSize;
  }

  return { products, activeCategoryIds };
}

export async function fetchPublicCategoriesForSitemap(activeCategoryIds) {
  const client = getPublicSupabaseClient();
  if (!client) return [];

  const { data, error } = await client
    .from("categories")
    .select("id,slug,parent_id,noindex,updated_at,created_at")
    .eq("status", "active")
    .order("display_order", { ascending: true, nullsFirst: false });

  if (error || !Array.isArray(data) || data.length === 0) return [];

  const visibleSubIds = new Set();
  for (const c of data) {
    if (c.parent_id && activeCategoryIds.has(String(c.id))) {
      visibleSubIds.add(String(c.id));
    }
  }

  const visibleMainIds = new Set();
  for (const c of data) {
    if (!c.parent_id) {
      const hasDirect = activeCategoryIds.has(String(c.id));
      const hasSub = data.some(
        (sub) => String(sub.parent_id) === String(c.id) && visibleSubIds.has(String(sub.id))
      );
      if (hasDirect || hasSub) visibleMainIds.add(String(c.id));
    }
  }

  return data.filter((c) => {
    if (c.noindex === true) return false;
    if (typeof c.slug !== "string" || !c.slug.trim()) return false;
    return c.parent_id ? visibleSubIds.has(String(c.id)) : visibleMainIds.has(String(c.id));
  });
}

export async function fetchPublicCollectionsForSitemap() {
  const client = getPublicSupabaseClient();
  if (!client) return [];
  const { data, error } = await client
    .from("collections")
    .select("slug,noindex,updated_at,created_at")
    .eq("status", "active")
    .limit(1000);
  if (error || !Array.isArray(data)) return [];
  return data.filter(
    (c) => c.noindex !== true && typeof c.slug === "string" && c.slug.trim().length > 0
  );
}

export async function fetchPublicPolicySlugsForSitemap() {
  const client = getPublicSupabaseClient();
  if (!client) return [];
  const { data, error } = await client
    .from("website_content")
    .select("content_data,updated_at")
    .eq("section_key", "policies")
    .eq("is_active", true)
    .maybeSingle();
  if (error || !data?.content_data || typeof data.content_data !== "object") return [];

  const policyMap = {
    about: "about_us",
    shipping: "shipping_policy",
    returns: "return_policy",
    privacy: "privacy_policy",
    terms: "terms_conditions",
  };

  return Object.entries(policyMap)
    .filter(([, field]) => typeof data.content_data[field] === "string" && data.content_data[field].trim())
    .map(([slug]) => ({ slug, updated_at: data.updated_at || null }));
}
