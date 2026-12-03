import type { Metadata } from "next";
import Link from "next/link";
import { notFound, permanentRedirect } from "next/navigation";
import Listing, { type SP } from "@/components/Listing";
import CategoryAnalytics from "@/components/CategoryAnalytics";
import JsonLd from "@/components/seo/JsonLd";
import { getCategories, descendantIds, getSettings } from "@/lib/data";
import {
  buildBreadcrumbJsonLd,
  buildCanonicalUrl,
  buildCollectionPageJsonLd,
  cleanMetaText,
  getBrandName,
  getSiteUrl,
  parseKeywords,
  resolveOgImages,
} from "@/lib/seo";
import { categoryHref, normalizeSlugPathSegment } from "@/lib/slug";

export async function generateMetadata({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<SP>;
}): Promise<Metadata> {
  const [{ slug }, sp, cats, settings] = await Promise.all([
    params,
    searchParams,
    getCategories(),
    getSettings(),
  ]);
  const norm = normalizeSlugPathSegment(slug);
  const c = cats.find((x) => normalizeSlugPathSegment(x.slug) === norm);
  if (!c) notFound();
  if (slug !== c.slug) permanentRedirect(categoryHref(c.slug));

  const brandName = getBrandName(settings);
  const hasFilters = Boolean(sp.sort || sp.min || sp.max || sp.size || sp.q);
  const pageNum = Math.max(1, parseInt(sp.page ?? "1", 10) || 1);
  const baseTitle = c.seo_title?.trim() || c.name;
  const title = !hasFilters && pageNum > 1 ? `${baseTitle} — Page ${pageNum}` : baseTitle;
  const description = cleanMetaText(
    c.seo_description || c.description || `Explore ${c.name} clothing and essentials at ${brandName}.`,
    160
  );

  const canonicalBase = buildCanonicalUrl(categoryHref(c.slug), c.canonical_url);
  const canonical =
    !hasFilters && pageNum > 1 && canonicalBase
      ? `${canonicalBase}?page=${pageNum}`
      : canonicalBase;
  const keywords = parseKeywords(c.seo_keywords, [c.name, brandName]);
  const ogTitle = c.og_title?.trim() || title;
  const ogDescription = cleanMetaText(c.og_description || description, 160);
  const ogImages = resolveOgImages([c.og_image, c.image_url], c.image_alt_text?.trim() || c.name);

  return {
    title,
    description,
    ...(keywords.length > 0 ? { keywords } : {}),
    ...(canonical ? { alternates: { canonical } } : {}),
    robots:
      hasFilters || c.noindex
        ? { index: false, follow: true }
        : { index: true, follow: true },
    openGraph: {
      type: "website",
      title: ogTitle,
      description: ogDescription,
      siteName: brandName,
      ...(canonical ? { url: canonical } : {}),
      ...(ogImages.length > 0 ? { images: ogImages } : {}),
    },
    twitter: {
      card: ogImages.length > 0 ? "summary_large_image" : "summary",
      title: ogTitle,
      description: ogDescription,
      ...(ogImages.length > 0 ? { images: ogImages.map((img) => img.url) } : {}),
    },
  };
}

export default async function CategoryPage({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: Promise<SP> }) {
  const [{ slug }, sp, cats, settings] = await Promise.all([params, searchParams, getCategories(), getSettings()]);
  const norm = normalizeSlugPathSegment(slug);
  const cat = cats.find((c) => normalizeSlugPathSegment(c.slug) === norm);
  if (!cat) notFound();
  if (slug !== cat.slug) permanentRedirect(categoryHref(cat.slug));

  const parent = cat.parent_id ? cats.find((c) => c.id === cat.parent_id) : null;
  const subcats = cats.filter((c) => c.parent_id === cat.id);
  const brandName = getBrandName(settings);
  const siteUrl = getSiteUrl();
  const canonical = buildCanonicalUrl(categoryHref(cat.slug), cat.canonical_url);

  const breadcrumbItems = [
    { name: "Home", path: "/" },
    { name: "Categories", path: "/categories" },
    ...(parent ? [{ name: parent.name, path: categoryHref(parent.slug) }] : []),
    { name: cat.name, path: categoryHref(cat.slug) },
  ];
  const breadcrumbJsonLd = buildBreadcrumbJsonLd(breadcrumbItems, siteUrl);
  const collectionJsonLd = buildCollectionPageJsonLd({
    name: cat.name,
    description: cleanMetaText(
      cat.seo_description || cat.description || `Explore ${cat.name} apparel at ${brandName}.`,
      200
    ),
    url: canonical,
  });

  return (
    <div className="content-full w-full min-w-0 py-6 sm:py-10">
      <JsonLd data={[breadcrumbJsonLd, collectionJsonLd]} />
      <CategoryAnalytics categoryId={cat.id} categorySlug={cat.slug} />
      <nav aria-label="Breadcrumb" className="mb-4 text-xs sm:text-sm text-muted">
        <Link href="/" className="hover:text-brand">Home</Link> /{" "}
        <Link href="/categories" className="hover:text-brand">Categories</Link> /{" "}
        {parent && <><Link href={categoryHref(parent.slug)} className="hover:text-brand">{parent.name}</Link> / </>}
        <span className="text-brand font-medium">{cat.name}</span>
      </nav>
      <h1 className="section-title">{cat.name}</h1>
      {cat.description && <p className="mt-2 max-w-2xl fluid-body text-muted">{cat.description}</p>}
      {subcats.length > 0 && (
        <nav aria-label="Subcategories" className="mt-4 flex flex-wrap gap-2">
          {subcats.map((sub) => (
            <Link
              key={sub.id}
              href={categoryHref(sub.slug)}
              className="rounded-full border border-line bg-white px-3 py-1 text-xs font-medium text-ink transition-colors hover:border-brand hover:text-brand"
            >
              {sub.name}
            </Link>
          ))}
        </nav>
      )}
      <div className="mt-6 sm:mt-8 w-full min-w-0">
        <Listing basePath={categoryHref(cat.slug)} sp={sp} categoryIds={descendantIds(cats, cat.id)} types={subcats.map((c) => ({ name: c.name, href: categoryHref(c.slug) }))} />
      </div>
    </div>
  );
}
