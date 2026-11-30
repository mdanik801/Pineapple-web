import Link from "next/link";
import SmartImage from "@/components/SmartImage";
import { money } from "@/lib/format";
import type { ProductCardData } from "@/lib/data";

type Props = {
  products: ProductCardData[];
  label?: string;
  heading?: string;
  shopAllText?: string;
  shopAllHref?: string;
};

export default function EditorialShowcase({
  products,
  label = "Selected from the collection",
  heading = "Featured pieces",
  shopAllText = "Shop all",
  shopAllHref = "/shop",
}: Props) {
  if (!products.length) return null;

  return (
    <section className="w-full border-t border-black/10 bg-[#f7f7f5] pt-6 sm:pt-8 lg:pt-10 pb-6 sm:pb-8 lg:pb-10">
      <div className="content-full">
        <div className="relative mb-8 border-b border-black/10 pb-4 sm:mb-10">
          <div className="px-1 text-center">
            {label ? <p className="fluid-eyebrow mb-2 font-medium uppercase text-[#4B5563]">{label}</p> : null}
            {heading ? <h2 className="section-title">{heading}</h2> : null}
          </div>
          {shopAllText && shopAllHref ? (
            <Link href={shopAllHref} className="mt-3 inline-block w-full text-center text-xs font-medium uppercase tracking-[.12em] text-[#4B5563] underline decoration-black/20 underline-offset-4 transition-colors duration-200 hover:text-[#111827] sm:absolute sm:right-0 sm:bottom-4 sm:mt-0 sm:w-auto sm:text-right sm:text-sm">{shopAllText}</Link>
          ) : null}
        </div>

        <div className="product-grid-responsive">
          {products.map((product, idx) => (
            <article key={product.id} className="product-card-shell group flex h-full min-h-0 min-w-0 flex-col">
              <Link href={`/product/${product.slug}`} aria-label={product.name} className="relative block aspect-[4/5] w-full shrink-0 overflow-hidden rounded-[8px] bg-white">
                {product.image
                  ? <SmartImage src={product.image} alt={product.name} sizes="(max-width: 639px) 50vw, (max-width: 1023px) 33vw, 25vw" priority={idx < 4} className="h-full w-full object-cover transition-transform duration-700 ease-out group-hover:scale-[1.025]" />
                  : <div aria-hidden="true" className="absolute inset-0 bg-neutral-100" />}
                {product.image2 && <SmartImage src={product.image2} alt="" sizes="(max-width: 639px) 50vw, (max-width: 1023px) 33vw, 25vw" className="h-full w-full object-cover opacity-0 transition-opacity duration-500 group-hover:opacity-100" />}
              </Link>
              <div className="flex flex-1 min-h-0 flex-col justify-between gap-2 border-b border-black/15 py-3 sm:py-4">
                <Link href={`/product/${product.slug}`} className="product-card-title font-semibold text-[#111827] transition-colors duration-200 hover:text-brand break-words">{product.name}</Link>
                <p className="mt-auto flex flex-wrap items-baseline gap-x-2 gap-y-0.5 pt-1">
                  <span className="product-card-price font-medium text-[#111827]">{money(product.price)}</span>
                  {product.price < product.regular_price && (
                    <span className="product-card-compare text-muted line-through">{money(product.regular_price)}</span>
                  )}
                </p>
              </div>
            </article>
          ))}
        </div>
      </div>
    </section>
  );
}