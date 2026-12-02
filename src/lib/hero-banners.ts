import { normalizeBannerLayoutConfig, type BannerLayoutConfig } from "@/lib/banner-layout";

export type HeroSettings = {
  background?: {
    image_url?: string | null;
    mobile_image_url?: string | null;
    color?: string | null;
    overlay_color?: string | null;
    overlay_opacity?: number | null;
    position?: string | null;
    custom_position?: string | null;
    size?: string | null;
    repeat?: string | null;
  };
  layout?: {
    height_type?: string | null;
    desktop_height?: string | null;
    min_height?: string | null;
    max_height?: string | null;
    mobile_height?: string | null;
    content_alignment?: string | null;
    text_alignment?: string | null;
    banner_image_fit?: string | null;
    banner_image_position?: string | null;
    desktop_layout?: string | null;
    mobile_layout?: string | null;
  };
};

export type HeroBanner = {
  id: string;
  title: string;
  subtitle: string | null;
  description: string | null;
  image_url: string;
  mobile_image_url: string | null;
  cta_text: string | null;
  cta_link: string | null;
  settings?: HeroSettings | null;
  layout_config?: BannerLayoutConfig | null;
};

type JsonObject = Record<string, unknown>;

function isObject(value: unknown): value is JsonObject {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function text(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function imageSource(value: unknown): string | null {
  const source = text(value);
  if (!source) return null;
  if (source.startsWith("/") && !source.startsWith("//")) return source;

  try {
    const url = new URL(source);
    if (url.protocol === "https:" || url.protocol === "http:") {
      return source;
    }
  } catch {}

  return null;
}

function safeLink(value: unknown): string | null {
  const link = text(value);
  if (!link) return null;
  if (link.startsWith("/") && !link.startsWith("//")) return link;
  if (link.startsWith("#") && link.length > 1) return `/${link}`;

  try {
    const url = new URL(link);
    return url.protocol === "https:" || url.protocol === "http:" ? link : null;
  } catch {
    return /^[A-Za-z0-9][A-Za-z0-9._~/-]*(?:[?#][^\s]*)?$/.test(link) ? `/${link}` : null;
  }
}

function isDeleted(banner: JsonObject): boolean {
  const deletedAt = text(banner.deleted_at);
  const status = text(banner.status)?.toLowerCase();
  return banner.deleted === true || banner.is_deleted === true || !!deletedAt || status === "deleted";
}

export function normalizeHeroBanners(contentData: unknown, allowedImageHost?: string): HeroBanner[] {
  const root = isObject(contentData) ? contentData : null;
  const wrappedBanners = root && Array.isArray(root.banners) ? root.banners : null;
  const legacyBanner = root && !wrappedBanners ? root : null;
  const records = Array.isArray(contentData)
    ? contentData
    : wrappedBanners ?? (legacyBanner ? [legacyBanner] : []);

  return records.flatMap((value, index) => {
    if (!isObject(value) || isDeleted(value)) return [];

    const isLegacy = value === legacyBanner;
    const active =
      value.active !== undefined
        ? value.active === true
        : isLegacy || value.is_active !== undefined
        ? value.is_active !== false
        : true;
    const status = text(value.status)?.toLowerCase();
    if (!active || status === "inactive") return [];

    void allowedImageHost;
    const image = imageSource(value.banner_url ?? value.image_url);
    if (!image) return [];

    const headline = text(value.headline) ?? text(value.title) ?? "";
    const title = /[\p{L}\p{N}]/u.test(headline) ? headline : "";
    const settings = isObject(value.settings) ? (value.settings as HeroSettings) : null;
    const layout_config = normalizeBannerLayoutConfig(value.layout_config);
    return [{
      id: text(value.id) ?? `hero-banner-${index}`,
      title,
      subtitle: text(value.subheadline) ?? text(value.subtitle),
      description: text(value.description),
      image_url: image,
      mobile_image_url: imageSource(value.mobile_image_url),
      cta_text: text(value.cta_text) ?? text(value.button_text),
      cta_link: safeLink(value.cta_link ?? value.button_url),
      settings,
      layout_config,
    }];
  });
}