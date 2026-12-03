import type { Metadata } from "next";
import { Inter, Playfair_Display, Cinzel } from "next/font/google";
import { Suspense } from "react";
import "./globals.css";
import Header from "@/components/Header";
import Footer from "@/components/Footer";
import CartDrawer from "@/components/CartDrawer";
import ChromeGate from "@/components/ChromeGate";
import AnalyticsTracker from "@/components/AnalyticsTracker";
import ScrollRestoration from "@/components/ScrollRestoration";
import { getSettings, getShippingZones, getBanners } from "@/lib/data";
import { money } from "@/lib/format";
import {
  buildCanonicalUrl,
  cleanMetaText,
  getBrandName,
  getDefaultDescription,
  getGoogleVerificationCode,
  getSiteUrl,
  isValidHttpUrl,
  parseKeywords,
  resolveOgImages,
} from "@/lib/seo";

const sans = Inter({ variable: "--font-sans-var", subsets: ["latin"], weight: ["400", "500", "600", "700"] });
const serif = Playfair_Display({ variable: "--font-serif-var", subsets: ["latin"] });
const cinzel = Cinzel({ variable: "--font-cinzel-var", subsets: ["latin"], weight: ["600", "700"] });

export async function generateMetadata(): Promise<Metadata> {
  const [settings, banners] = await Promise.all([
    getSettings(),
    getBanners().catch(() => []),
  ]);
  const brandName = getBrandName(settings);
  const description = cleanMetaText(getDefaultDescription(settings), 160);
  const siteUrl = getSiteUrl();
  const canonical = buildCanonicalUrl("/");
  const googleCode = getGoogleVerificationCode();
  const faviconRaw = settings?.company_favicon?.trim();
  const faviconUrl = isValidHttpUrl(faviconRaw) ? faviconRaw : "/icon.png";
  const heroImage = banners?.[0]?.image_url || null;
  const ogImages = resolveOgImages([heroImage, settings?.company_logo], brandName);

  return {
    ...(siteUrl ? { metadataBase: new URL(siteUrl) } : {}),
    title: { default: brandName, template: `%s | ${brandName}` },
    description,
    applicationName: brandName,
    keywords: parseKeywords([
      brandName,
      `${brandName} Fashion`,
      "Modest Fashion",
      "Everyday Apparel",
      "Menswear",
      "Garments",
      "Bangladesh Clothing",
    ]),
    ...(canonical ? { alternates: { canonical } } : {}),
    ...(googleCode ? { verification: { google: googleCode } } : {}),
    robots: {
      index: true,
      follow: true,
      googleBot: {
        index: true,
        follow: true,
        "max-video-preview": -1,
        "max-image-preview": "large",
        "max-snippet": -1,
      },
    },
    icons: {
      icon: [{ url: faviconUrl }],
      shortcut: [{ url: faviconUrl }],
      apple: [{ url: faviconUrl }],
    },
    openGraph: {
      type: "website",
      locale: "en_US",
      siteName: brandName,
      title: brandName,
      description,
      ...(canonical ? { url: canonical } : {}),
      ...(ogImages.length > 0 ? { images: ogImages } : {}),
    },
    twitter: {
      card: ogImages.length > 0 ? "summary_large_image" : "summary",
      title: brandName,
      description,
      ...(ogImages.length > 0 ? { images: ogImages.map((img) => img.url) } : {}),
    },
  };
}

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const free = (await getShippingZones()).find((z) => z.free_shipping_threshold != null);
  const note = free ? `Delivery is FREE inside ${free.name} on orders over ${money(free.free_shipping_threshold)}. Shipping calculated at checkout.` : undefined;
  return (
    <html lang="en" className={`${sans.variable} ${serif.variable} ${cinzel.variable}`}>
      <body suppressHydrationWarning className="flex min-h-screen flex-col">
        <ChromeGate><Header /></ChromeGate>
        <main className="flex-1 w-full min-w-0">{children}</main>
        <ChromeGate><Footer /></ChromeGate>
        <CartDrawer note={note} />
        <Suspense fallback={null}>
          <ScrollRestoration />
        </Suspense>
        <Suspense fallback={null}>
          <AnalyticsTracker />
        </Suspense>
      </body>
    </html>
  );
}
