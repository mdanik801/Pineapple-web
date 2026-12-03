// src/app/manifest.js
import { getBrandName, getDefaultDescription, isValidHttpUrl } from "@/lib/seo";
import { getPublicBrandingSettings } from "@/lib/supabase-public";

export const dynamic = "force-dynamic";

export default async function manifest() {
  const settings = await getPublicBrandingSettings();
  const brandName = getBrandName(settings);
  const description = getDefaultDescription(settings);
  const dbFavicon = settings?.company_favicon?.trim();

  const icons = [];
  if (isValidHttpUrl(dbFavicon)) {
    const lower = dbFavicon.toLowerCase().split("?")[0];
    const type = lower.endsWith(".svg")
      ? "image/svg+xml"
      : lower.endsWith(".ico")
      ? "image/x-icon"
      : "image/png";
    icons.push({ src: dbFavicon, sizes: "any", type });
  }
  icons.push({ src: "/icon.png", sizes: "128x128", type: "image/png" });

  return {
    name: brandName,
    short_name: brandName,
    description,
    start_url: "/",
    display: "standalone",
    background_color: "#ffffff",
    theme_color: "#0A3C2A",
    icons,
  };
}
