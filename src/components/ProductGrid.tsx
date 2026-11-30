import ProductCard from "./ProductCard";
import type { ProductCardData } from "@/lib/data";

export default function ProductGrid({ products }: { products: ProductCardData[] }) {
  return (
    <div className="product-grid-responsive [&>*]:min-w-0">
      {products.map((p, i) => (
        <div key={p.id} className="flex h-full w-full min-w-0 flex-col">
          <ProductCard p={p} priority={i < 4} />
        </div>
      ))}
    </div>
  );
}
