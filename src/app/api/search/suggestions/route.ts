import { NextRequest, NextResponse } from "next/server";
import { getCategories, descendantIds, searchSuggestions, getSearchBootstrapProducts } from "@/lib/data";
import { normalizeSearchQuery } from "@/lib/search-utils";
import { normalizeSlugPathSegment } from "@/lib/slug";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  try {
    const sp = request.nextUrl.searchParams;
    const isBootstrap = sp.get("bootstrap") === "1";

    if (isBootstrap) {
      const rawLim = Number(sp.get("limit") ?? "48");
      const safeLim = Math.max(1, Math.min(60, Number.isFinite(rawLim) ? rawLim : 48));
      const items = await getSearchBootstrapProducts(safeLim);
      return NextResponse.json(
        { items, bootstrap: true, query: "", error: null, unavailable: false },
        {
          status: 200,
          headers: { "Cache-Control": "private, no-cache, no-store, must-revalidate" },
        },
      );
    }

    const query = normalizeSearchQuery(sp.get("q") ?? "");
    const rawLimit = Number(sp.get("limit") ?? "8");
    const limit = Math.max(1, Math.min(12, Number.isFinite(rawLimit) ? rawLimit : 8));
    const catSlug = normalizeSlugPathSegment(normalizeSearchQuery(sp.get("cat") ?? ""));

    if (!query) {
      return NextResponse.json(
        { items: [], query: "", error: null, unavailable: false },
        { status: 200, headers: { "Cache-Control": "no-store" } },
      );
    }

    let categoryIds: string[] | undefined;
    if (catSlug) {
      const cats = await getCategories().catch(() => []);
      const cat = cats.find((c) => normalizeSlugPathSegment(c.slug) === catSlug);
      if (cat) categoryIds = descendantIds(cats, cat.id);
    }

    const res = await searchSuggestions({ q: query, limit, categoryIds });

    if (res.unavailable) {
      return NextResponse.json(
        {
          items: [],
          query: res.query,
          error: res.error || "Search is temporarily unavailable. Please try again.",
          unavailable: true,
        },
        { status: 503, headers: { "Cache-Control": "no-store" } },
      );
    }

    return NextResponse.json(
      {
        items: res.suggestions,
        query: res.query,
        error: null,
        unavailable: false,
      },
      {
        status: 200,
        headers: { "Cache-Control": "private, no-cache, no-store, must-revalidate" },
      },
    );
  } catch {
    return NextResponse.json(
      {
        items: [],
        query: "",
        error: "Search is temporarily unavailable. Please try again.",
        unavailable: true,
      },
      { status: 503, headers: { "Cache-Control": "no-store" } },
    );
  }
}
