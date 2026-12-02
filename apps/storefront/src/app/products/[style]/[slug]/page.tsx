import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { PRODUCTS, defaultConfig, fromPrice } from "@jemsutra/design-engine";
import { getDesign, getDesigns } from "@/lib/designs";
import { Designer } from "@/components/designer/Designer";
import { designImageUrl } from "@/lib/media";
import { BRAND_NAME, SITE_OPEN_GRAPH } from "@/lib/brand";
import { jsonLd, siteUrl } from "@/lib/site";

const TYPE_LABEL: Record<string, string> = { ring: "Rings", necklace: "Necklaces", bracelet: "Bracelets", earring: "Earrings" };

export async function generateStaticParams() {
  // Pre-render published designs. Cache Components needs at least one route, so if the
  // backend is down at build time fall back to the starter designs; designs added
  // later in the admin are rendered on their first visit.
  const designs = await getDesigns();
  return (designs.length ? designs : PRODUCTS).map((p) => ({ style: p.styleCode, slug: p.slug }));
}

export async function generateMetadata(props: PageProps<"/products/[style]/[slug]">): Promise<Metadata> {
  const { style } = await props.params;
  const product = await getDesign(style);
  if (!product) return {};
  const image = designImageUrl(product, defaultConfig(product), { width: 1200 });
  return {
    title: product.name,
    description: product.description,
    // One canonical URL per design: the designer's option query strings (?m=...&s1=...) are views of it.
    ...(siteUrl() ? { alternates: { canonical: `/products/${product.styleCode}/${product.slug}` } } : {}),
    openGraph: { ...SITE_OPEN_GRAPH, title: product.name, description: product.description, images: [{ url: image, alt: product.name }] },
    twitter: { card: "summary_large_image", title: product.name, description: product.description, images: [image] },
  };
}

/**
 * The page shell is shared by every product URL, so the `params` read happens
 * inside <Suspense> (instant navigation with Partial Prefetching).
 */
export default function ProductPage(props: PageProps<"/products/[style]/[slug]">) {
  return (
    <div className="mx-auto max-w-7xl px-4 sm:px-6 pt-6 pb-28 lg:pb-10">
      <Suspense fallback={<DesignerFallback />}>
        <ProductContent params={props.params} />
      </Suspense>
    </div>
  );
}

async function ProductContent({ params }: { params: PageProps<"/products/[style]/[slug]">["params"] }) {
  const { style } = await params;
  const product = await getDesign(style);
  if (!product) notFound();

  const productLd = {
    "@context": "https://schema.org",
    "@type": "Product",
    name: product.name,
    sku: product.styleCode,
    description: product.description,
    image: designImageUrl(product, defaultConfig(product), { width: 1200 }),
    brand: { "@type": "Brand", name: BRAND_NAME },
    offers: {
      "@type": "AggregateOffer",
      priceCurrency: "PKR",
      lowPrice: fromPrice(product),
      highPrice: Math.max(...product.metals.map((m) => m.price)),
      availability: "https://schema.org/MadeToOrder",
    },
  };

  const base = siteUrl();
  const category = TYPE_LABEL[product.type] ?? "Jewelry";
  const breadcrumbLd = base
    ? {
        "@context": "https://schema.org",
        "@type": "BreadcrumbList",
        itemListElement: [
          { "@type": "ListItem", position: 1, name: "Home", item: new URL("/", base).toString() },
          { "@type": "ListItem", position: 2, name: product.name, item: new URL(`/products/${product.styleCode}/${product.slug}`, base).toString() },
        ],
      }
    : null;

  return (
    <>
      <nav aria-label="Breadcrumb" className="text-xs text-muted mb-6">
        <ol className="flex flex-wrap items-center gap-x-1.5">
          <li><Link href="/" className="hover:text-brand">Home</Link></li>
          <li aria-hidden>/</li>
          <li><Link href="/#collection" className="hover:text-brand">{category}</Link></li>
          <li aria-hidden>/</li>
          <li><span aria-current="page" className="text-ink">{product.name}</span></li>
        </ol>
      </nav>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLd(productLd) }} />
      {breadcrumbLd && <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLd(breadcrumbLd) }} />}
      <Suspense fallback={<DesignerFallback name={product.name} />}>
        <Designer product={product} />
      </Suspense>
    </>
  );
}

function DesignerFallback({ name }: { name?: string }) {
  return (
    <div className="grid gap-10 lg:grid-cols-[1.25fr_1fr]">
      <div className="aspect-[4/3] rounded-sm tile animate-pulse" />
      <div>
        {name ? <h1 className="text-3xl sm:text-4xl">{name}</h1> : <div className="h-10 w-2/3 bg-sand animate-pulse rounded-sm" />}
        <div className="mt-6 space-y-3">
          {Array.from({ length: 5 }, (_, i) => (
            <div key={i} className="h-12 bg-sand animate-pulse rounded-sm" />
          ))}
        </div>
      </div>
    </div>
  );
}
