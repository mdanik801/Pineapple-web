export const BRAND = "Pineapple";

function toFinitePrice(v: unknown): number | null {
  if (v === null || v === undefined || v === "") return null;
  const n = typeof v === "number" ? v : Number(v);
  return Number.isFinite(n) ? n : null;
}

export function money(n: number | null | undefined) {
  const raw = Number(n ?? 0);
  const v = Number.isFinite(raw) ? raw : 0;
  return "৳" + v.toLocaleString("en-US", { maximumFractionDigits: 0 });
}

export function effectivePrice(
  regular: number | string | null | undefined,
  sale: number | string | null | undefined,
) {
  const r = toFinitePrice(regular);
  const s = toFinitePrice(sale);
  if (r != null && r > 0) {
    return s != null && s > 0 && s < r ? s : r;
  }
  return s != null && s > 0 ? s : 0;
}

export function discountPct(
  regular: number | string | null | undefined,
  sale: number | string | null | undefined,
) {
  const r = toFinitePrice(regular);
  if (r == null || r <= 0) return 0;
  const p = effectivePrice(r, sale);
  return p < r ? Math.round((1 - p / r) * 100) : 0;
}

export type PriceCandidate = {
  regular_price?: number | string | null;
  sale_price?: number | string | null;
  status?: string | null;
};

/**
 * Canonical display-pricing resolver shared across cards, search, product details, and order validation.
 * Falls back to active variants when parent product regular_price is missing/zero (bulk uploads),
 * promotes positive sale_price if regular_price is missing/zero, and ignores invalid discounts (sale >= regular).
 */
export function resolveProductDisplayPricing(
  product: PriceCandidate & { product_variants?: PriceCandidate[] | null; variants?: PriceCandidate[] | null },
): { regular_price: number; sale_price: number | null } {
  const normalizePair = (regRaw: unknown, saleRaw: unknown): { regular_price: number; sale_price: number | null } | null => {
    const r = toFinitePrice(regRaw);
    const s = toFinitePrice(saleRaw);
    if (r != null && r > 0) {
      return { regular_price: r, sale_price: s != null && s > 0 && s < r ? s : null };
    }
    if (s != null && s > 0) {
      return { regular_price: s, sale_price: null };
    }
    return null;
  };

  const pReg = toFinitePrice(product?.regular_price);
  if (pReg != null && pReg > 0) {
    const pSale = toFinitePrice(product?.sale_price);
    return { regular_price: pReg, sale_price: pSale != null && pSale > 0 && pSale < pReg ? pSale : null };
  }

  const rawVariants = product?.product_variants ?? product?.variants ?? [];
  const activeVariants = rawVariants.filter((v) => !v?.status || v.status === "active");
  const candidateVariants = activeVariants.length > 0 ? activeVariants : rawVariants;
  const priced = candidateVariants
    .map((v) => normalizePair(v?.regular_price, v?.sale_price))
    .filter((v): v is { regular_price: number; sale_price: number | null } => v !== null);

  if (priced.length > 0) {
    return priced.reduce((best, cur) =>
      effectivePrice(cur.regular_price, cur.sale_price) < effectivePrice(best.regular_price, best.sale_price)
        ? cur
        : best
    );
  }

  return normalizePair(product?.regular_price, product?.sale_price) ?? { regular_price: 0, sale_price: null };
}

export function formatDate(d: string | Date) {
  return new Date(d).toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" });
}
