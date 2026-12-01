import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { formatMoney } from "@jemsutra/design-engine";
import { AddToCart } from "@/components/shop/AddToCart";
import { ClientProductCard } from "@/components/shop/ClientProductCard";
import { CLIENT_ROBOTS, ClientShell, TestOnlyTag } from "@/components/shop/ClientShell";
import { ImageGallery } from "@/components/shop/ImageGallery";
import { getClientCatalog, getClientProduct } from "@/lib/client-catalog";
import { relatedTo } from "@/lib/shop-browse";
import { CLIENT_BASE, CLIENT_HANDLE_RE } from "@/lib/client-guard";
import { fromPrice, photoDescription } from "@/lib/shop-shared";

export const metadata: Metadata = { title: "Client piece (test)", robots: CLIENT_ROBOTS };

export default function ClientProductPage(props: { params: Promise<{ handle: string }> }) {
  return (
    <ClientShell>
      <Suspense fallback={<ProductSkeleton />}>
        <Product params={props.params} />
      </Suspense>
    </ClientShell>
  );
}

async function Product({ params }: { params: Promise<{ handle: string }> }) {
  const { handle } = await params;
  if (!CLIENT_HANDLE_RE.test(handle)) notFound();
  const [r, all] = await Promise.all([getClientProduct(handle), getClientCatalog()]);
  if (r.status === "disabled" || r.status === "missing") notFound();
  if (r.status === "error") {
    return (
      <div role="status" className="tile p-6 max-w-2xl">
        <h1 className="text-2xl">The test store is not reachable</h1>
        <p className="mt-2 text-sm text-muted">{r.message} Start the isolated test backend and reload.</p>
      </div>
    );
  }
  const p = r.product;
  const price = fromPrice(p);
  const related = all.status === "ok" ? relatedTo(all.products, p, 4) : [];

  return (
    <>
      <nav aria-label="Breadcrumb" className="text-xs text-muted">
        <Link href={CLIENT_BASE} className="hover:text-brand">Client collection</Link>
        <span aria-hidden> / </span>
        <span>{p.category ?? "Jewelry"}</span>
        <span aria-hidden> / </span>
        <span className="text-ink">{p.title}</span>
      </nav>

      <div className="mt-6 grid gap-8 lg:gap-12 lg:grid-cols-2">
        <ImageGallery
          title={p.title}
          images={p.images.map((im) => ({ key: im.url, src: im.url, large: im.url, thumb: im.url, alt: im.alt }))}
        />

        <div className="min-w-0">
          <p className="eyebrow text-brand flex flex-wrap items-center gap-2">
            <TestOnlyTag />
            <span>{p.category ?? "Jewelry"}</span>
          </p>
          <h1 className="mt-3 text-3xl sm:text-4xl leading-tight break-words">{p.title}</h1>
          {p.labels.titleProvisional && <p className="mt-1 text-xs text-muted">Working title - the final name will follow.</p>}
          <p className="mt-4 text-2xl">
            {price ? `${price.varies ? "From " : ""}${formatMoney(price.amount, price.currency)}` : "Price unavailable"}
            {p.labels.priceSynthetic && <span className="ml-2 align-middle text-xs text-muted border border-line px-1.5 py-0.5">Synthetic test price</span>}
          </p>
          <p className="mt-5 text-sm text-muted leading-relaxed max-w-prose">
            {photoDescription(p.photoRoles)} Metal, stones, size and care details have not been confirmed yet, so they are not
            listed here.
          </p>

          <AddToCart product={p} />

          <p className="mt-6 text-xs text-muted">Test listing for local development. Orders placed here use synthetic data only and are never fulfilled.</p>
        </div>
      </div>

      {related.length > 0 && (
        <section className="mt-20" aria-labelledby="related-heading">
          <h2 id="related-heading" className="text-2xl">More pieces</h2>
          <ul className="mt-6 grid grid-cols-2 lg:grid-cols-4 gap-x-4 gap-y-8 sm:gap-x-6">
            {related.map((rp) => (
              <li key={rp.id}>
                <ClientProductCard product={rp} />
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  );
}

function ProductSkeleton() {
  return (
    <div aria-hidden className="grid gap-10 lg:grid-cols-2 animate-pulse">
      <div className="aspect-square tile" />
      <div>
        <div className="h-3 w-24 bg-sand" />
        <div className="mt-3 h-9 w-3/4 bg-sand" />
        <div className="mt-4 h-7 w-32 bg-sand" />
        <div className="mt-8 h-12 w-full bg-sand" />
      </div>
    </div>
  );
}
