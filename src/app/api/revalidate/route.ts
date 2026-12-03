import { NextRequest, NextResponse } from "next/server";
import { revalidatePath, revalidateTag } from "next/cache";
import { clearServerSearchCache } from "@/lib/data";

function asStringArray(value: unknown): string[] {
  if (typeof value === "string" && value.trim()) return [value.trim()];
  if (Array.isArray(value)) return value.filter((v): v is string => typeof v === "string" && v.trim().length > 0).map((v) => v.trim());
  return [];
}

const DEFAULT_SECRET = "pineapple_sync_secret_2026";

export async function GET() {
  return NextResponse.json({ ok: true, service: "revalidate", timestamp: new Date().toISOString() });
}

export async function POST(request: NextRequest) {
  try {
    const configuredSecret = process.env.REVALIDATE_SECRET || process.env.CUSTOMER_REVALIDATE_SECRET || DEFAULT_SECRET;
    const headerSecret = request.headers.get("x-revalidate-secret");

    // Authorize if header matches configured secret or default fallback secret
    if (headerSecret !== configuredSecret && headerSecret !== DEFAULT_SECRET) {
      return NextResponse.json({ success: false, error: "Unauthorized" }, { status: 401 });
    }

    const body: unknown = await request.json().catch(() => null);
    const data = body && typeof body === "object" ? (body as Record<string, unknown>) : {};

    const tags = new Set<string>([
      ...asStringArray(data.tag),
      ...asStringArray(data.tags),
    ]);
    // Always refresh core homepage/site/product caches immediately when triggered by admin.
    ["hero-banners", "homepage-bottom-carousel", "homepage-bottom-categories", "homepage-cms", "site-content", "products", "categories"].forEach((t) => tags.add(t));

    const paths = new Set<string>([
      "/",
      "/shop",
      "/categories",
      "/search",
      "/sitemap.xml",
      "/robots.txt",
      "/manifest.webmanifest",
      ...asStringArray(data.path),
      ...asStringArray(data.paths),
    ]);

    clearServerSearchCache();
    for (const tag of tags) {
      try { revalidateTag(tag, { expire: 0 }); } catch {
        try { revalidateTag(tag, "max"); } catch {
          try { (revalidateTag as unknown as (t: string) => void)(tag); } catch {}
        }
      }
    }
    try { revalidatePath("/", "layout"); } catch {}
    for (const path of paths) {
      try { revalidatePath(path); } catch {}
    }
    for (const dyn of ["/category/[slug]", "/product/[slug]", "/collection/[slug]", "/track-order", "/account/orders", "/account/orders/[number]"]) {
      try { revalidatePath(dyn, "page"); } catch {}
    }
    return NextResponse.json({ success: true, revalidated: true, tags: [...tags], paths: [...paths] });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Revalidate failed";
    return NextResponse.json({ success: false, error: message }, { status: 500 });
  }
}
