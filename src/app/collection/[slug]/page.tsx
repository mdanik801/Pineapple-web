import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import ProductGrid from "@/components/ProductGrid";
import JsonLd from "@/components/seo/JsonLd";
import { getCollection, listProducts, getSettings } from "@/lib/data";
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

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const [{ slug }, settings] = await Promise.all([params, getSettings()]);
  const c = await getCollection(slug);
  if (!c) notFound();
  const brandName = getBrandName(settings);
  const title = c.seo_title?.trim() || c.name;
  const description = cleanMetaText(
    c.seo_description || c.description || `Explore the ${c.name} collection at ${brandName}.`,
    160
  );
  const canonical = buildCanonicalUrl(`/collection/${c.slug}`, c.canonical_url);
  const keywords = parseKeywords(c.seo_keywords, [c.name, brandName]);
  const ogImages = resolveOgImages([c.og_image, c.image_url], c.image_alt_text?.trim() || c.name);

  return {
    title,
    description,
    ...(keywords.length > 0 ? { keywords } : {}),
    ...(canonical ? { alternates: { canonical } } : {}),
    robots: c.noindex ? { index: false, follow: true } : { index: true, follow: true },
    openGraph: {
      type: "website",
      title: c.og_title?.trim() || title,
      description: cleanMetaText(c.og_description || description, 160),
      siteName: brandName,
      ...(canonical ? { url: canonical } : {}),
      ...(ogImages.length > 0 ? { images: ogImages } : {}),
    },
    twitter: {
      card: ogImages.length > 0 ? "summary_large_image" : "summary",
      title: c.og_title?.trim() || title,
      description: cleanMetaText(c.og_description || description, 160),
      ...(ogImages.length > 0 ? { images: ogImages.map((img) => img.url) } : {}),
    },
  };
}

export default async function CollectionPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const [c, settings] = await Promise.all([getCollection(slug), getSettings()]);
  if (!c) notFound();
  const { products } = await listProducts({ collectionId: c.id, limit: 40 });
  const brandName = getBrandName(settings);
  const siteUrl = getSiteUrl();
  const canonical = buildCanonicalUrl(`/collection/${c.slug}`, c.canonical_url);
  const breadcrumbJsonLd = buildBreadcrumbJsonLd(
    [
      { name: "Home", path: "/" },
      { name: "Shop", path: "/shop" },
      { name: c.name, path: `/collection/${c.slug}` },
    ],
    siteUrl
  );
  const collectionJsonLd = buildCollectionPageJsonLd({
    name: c.name,
    description: cleanMetaText(
      c.seo_description || c.description || `Explore the ${c.name} collection at ${brandName}.`,
      200
    ),
    url: canonical,
  });

  return (
    <div className="content-full w-full min-w-0 py-6 sm:py-10">
      <JsonLd data={[breadcrumbJsonLd, collectionJsonLd]} />
      <nav aria-label="Breadcrumb" className="mb-4 text-xs sm:text-sm text-muted">
        <Link href="/" className="hover:text-brand">Home</Link> /{" "}
        <Link href="/shop" className="hover:text-brand">Shop</Link> /{" "}
        <span className="text-brand font-medium">{c.name}</span>
      </nav>
      <h1 className="section-title">{c.name}</h1>
      {c.description && <p className="mt-2 max-w-2xl fluid-body text-muted">{c.description}</p>}
      <div className="mt-6 sm:mt-8 w-full min-w-0">
        {products.length ? <ProductGrid products={products} /> : <div className="py-16 text-center text-muted"><p>No products in this collection yet.</p><Link href="/shop" className="btn btn-primary mt-5">Browse all products</Link></div>}
      </div>
    </div>
  );
}
