import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import JsonLd from "@/components/seo/JsonLd";
import { getPolicies, getSettings } from "@/lib/data";
import {
  buildBreadcrumbJsonLd,
  buildCanonicalUrl,
  cleanMetaText,
  getBrandName,
  getSiteUrl,
} from "@/lib/seo";

const MAP: Record<string, [string, string]> = {
  about: ["About Us", "about_us"], shipping: ["Shipping Policy", "shipping_policy"], returns: ["Return Policy", "return_policy"],
  privacy: ["Privacy Policy", "privacy_policy"], terms: ["Terms & Conditions", "terms_conditions"],
};

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const [{ slug }, policies, settings] = await Promise.all([params, getPolicies(), getSettings()]);
  const m = MAP[slug];
  const content = m ? policies[m[1]] : null;
  if (!m || !content) notFound();
  const brandName = getBrandName(settings);
  const title = m[0];
  const description = cleanMetaText(content, 160);
  const canonical = buildCanonicalUrl(`/pages/${slug}`);

  return {
    title,
    description,
    ...(canonical ? { alternates: { canonical } } : {}),
    openGraph: {
      type: "website",
      title: `${title} | ${brandName}`,
      description,
      siteName: brandName,
      ...(canonical ? { url: canonical } : {}),
    },
  };
}

export default async function PolicyPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const m = MAP[slug];
  if (!m) notFound();
  const content = (await getPolicies())[m[1]];
  if (!content) notFound();
  const breadcrumbJsonLd = buildBreadcrumbJsonLd(
    [
      { name: "Home", path: "/" },
      { name: m[0], path: `/pages/${slug}` },
    ],
    getSiteUrl()
  );

  return (
    <div className="content-full w-full py-12"><div className="mx-auto max-w-3xl px-4 sm:px-6">
      <JsonLd data={breadcrumbJsonLd} />
      <nav aria-label="Breadcrumb" className="mb-4 text-xs sm:text-sm text-muted">
        <Link href="/" className="hover:text-brand">Home</Link> /{" "}
        <span className="text-brand font-medium">{m[0]}</span>
      </nav>
      <h1 className="section-title mb-6">{m[0]}</h1>
      <p className="whitespace-pre-line leading-8 text-ink/80">{content}</p>
    </div></div>
  );
}
