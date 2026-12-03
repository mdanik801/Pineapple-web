import type { Metadata } from "next";
import { redirect } from "next/navigation";
import Listing, { type SP } from "@/components/Listing";
import JsonLd from "@/components/seo/JsonLd";
import { getCategories, getSettings } from "@/lib/data";
import {
  buildBreadcrumbJsonLd,
  buildCanonicalUrl,
  buildCollectionPageJsonLd,
  getBrandName,
  getSiteUrl,
} from "@/lib/seo";
import { categoryHref } from "@/lib/slug";

export async function generateMetadata({
  searchParams,
}: {
  searchParams: Promise<SP & { category?: string }>;
}): Promise<Metadata> {
  const [sp, settings] = await Promise.all([searchParams, getSettings()]);
  const brandName = getBrandName(settings);
  const hasFilters = Boolean(sp.sort || sp.min || sp.max || sp.size || sp.q || sp.category);
  const pageNum = Math.max(1, parseInt(sp.page ?? "1", 10) || 1);
  const title = !hasFilters && pageNum > 1 ? `Shop All — Page ${pageNum}` : "Shop All";
  const description = `Browse all clothing, apparel, and essentials available at ${brandName}.`;
  const canonicalBase = buildCanonicalUrl("/shop");
  const canonical =
    !hasFilters && pageNum > 1 && canonicalBase
      ? `${canonicalBase}?page=${pageNum}`
      : canonicalBase;

  return {
    title,
    description,
    ...(canonical ? { alternates: { canonical } } : {}),
    robots: hasFilters ? { index: false, follow: true } : { index: true, follow: true },
    openGraph: {
      type: "website",
      title: `${title} | ${brandName}`,
      description,
      siteName: brandName,
      ...(canonical ? { url: canonical } : {}),
    },
    twitter: {
      card: "summary",
      title: `${title} | ${brandName}`,
      description,
    },
  };
}

export default async function Shop({ searchParams }: { searchParams: Promise<SP & { category?: string }> }) {
  const [sp, settings] = await Promise.all([searchParams, getSettings()]);
  if (sp.q) {
    const p = new URLSearchParams();
    for (const [k, v] of Object.entries(sp)) {
      if (!v) continue;
      p.set(k === "category" ? "cat" : k, v);
    }
    redirect(`/search?${p.toString()}`);
  }
  const cats = await getCategories();
  const siteUrl = getSiteUrl();
  const brandName = getBrandName(settings);
  const canonical = buildCanonicalUrl("/shop");
  const breadcrumbJsonLd = buildBreadcrumbJsonLd(
    [
      { name: "Home", path: "/" },
      { name: "Shop", path: "/shop" },
    ],
    siteUrl
  );
  const collectionJsonLd = buildCollectionPageJsonLd({
    name: `All Products — ${brandName}`,
    description: `Browse all products from ${brandName}.`,
    url: canonical,
  });

  return (
    <div className="content-full w-full min-w-0 py-4 sm:py-6">
      <JsonLd data={[breadcrumbJsonLd, collectionJsonLd]} />
      <h1 className="section-title mb-2.5 sm:mb-3">{sp.q ? "Search results" : "All Products"}</h1>
      <Listing basePath="/shop" sp={sp} types={cats.filter((c) => !c.parent_id).map((c) => ({ name: c.name, href: categoryHref(c.slug) }))} />
    </div>
  );
}
