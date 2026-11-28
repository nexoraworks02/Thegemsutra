import Link from "next/link";
import { formatMoney } from "@jemsutra/design-engine";
import { clientProductPath } from "@/lib/client-guard";
import { fromPrice, productAvailability, type ShopProduct } from "@/lib/shop-shared";
import { TestOnlyTag } from "./ClientShell";

export function ClientProductCard({ product }: { product: ShopProduct }) {
  const price = fromPrice(product);
  const avail = productAvailability(product);
  const img = product.images[0];
  return (
    <Link href={clientProductPath(product.handle)} className="group block focus-visible:outline-offset-4">
      <div className="relative aspect-square overflow-hidden rounded-sm tile bg-paper transition-shadow duration-300 group-hover:shadow-soft">
        {img ? (
          // eslint-disable-next-line @next/next/no-img-element -- served by the image service
          <img src={product.thumbnail ?? img.url} alt={img.alt} loading="lazy" className="h-full w-full object-contain transition-transform duration-500 group-hover:scale-[1.03]" />
        ) : (
          <span className="absolute inset-0 grid place-items-center text-xs text-muted">No photo</span>
        )}
        <TestOnlyTag className="absolute left-2 top-2" />
        {avail.state === "out" && <span className="absolute right-2 top-2 bg-white/95 border border-line px-1.5 py-0.5 text-[10px] text-sale">Out of stock</span>}
      </div>
      <p className="mt-3 eyebrow text-[10px] text-muted">{product.category ?? "Jewelry"}</p>
      <h3 className="mt-1 font-serif text-base sm:text-lg leading-snug group-hover:text-brand transition-colors">{product.title}</h3>
      <p className="mt-1 text-sm">
        {price ? `${price.varies ? "From " : ""}${formatMoney(price.amount, price.currency)}` : "Price unavailable"}
        <span className="text-xs text-muted"> · test price</span>
      </p>
      <p className={`mt-0.5 text-xs ${avail.state === "out" ? "text-sale" : avail.state === "low" ? "text-brand" : "text-muted"}`}>{avail.label}</p>
    </Link>
  );
}
