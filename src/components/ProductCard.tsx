import Link from "next/link";
import SmartImage from "./SmartImage";
import { money } from "@/lib/format";
import type { ProductCardData } from "@/lib/data";

export default function ProductCard({ p, priority }: { p: ProductCardData; priority?: boolean }) {
  const ease = "transition-[scale,opacity] duration-[1100ms] ease-[cubic-bezier(.19,1,.22,1)]";
  const main = p.image;
  const second = p.image2;

  return (
    <div className="product-card-shell group relative flex h-full min-w-0 flex-col">
      <div className="relative aspect-[5/6] shrink-0 overflow-hidden rounded-[8px] bg-brand-50">
        <Link href={`/product/${p.slug}`} aria-label={p.name} prefetch className="absolute inset-0 block">
          <SmartImage src={main} alt={p.name} priority={priority}
            sizes="(max-width: 639px) 50vw, (max-width: 1023px) 33vw, 25vw"
            className={`object-cover ${ease} will-change-[scale,opacity] group-hover:scale-110 ${second ? "group-hover:opacity-0" : ""}`} />
          {second && <SmartImage src={second} alt="" sizes="(max-width: 639px) 50vw, (max-width: 1023px) 33vw, 25vw" className={`object-cover opacity-0 ${ease} will-change-[scale,opacity] group-hover:scale-110 group-hover:opacity-100`} />}
        </Link>
      </div>
      <Link href={`/product/${p.slug}`} className="flex flex-1 flex-col items-center px-1.5 pt-3 text-center sm:px-2 sm:pt-4">
        <h3 className="product-card-title w-full font-semibold text-[#111827] transition-colors duration-300 group-hover:text-brand break-words">{p.name || "Unnamed product"}</h3>
        <p className="mt-auto pt-2 flex flex-wrap items-baseline justify-center gap-x-2 gap-y-0.5">
          <span className="product-card-price font-medium text-[#111827]">{money(p.price)}</span>
          {p.price < p.regular_price && (
            <span className="product-card-compare text-muted line-through">{money(p.regular_price)}</span>
          )}
        </p>
      </Link>
    </div>
  );
}
