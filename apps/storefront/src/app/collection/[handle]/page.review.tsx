import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ReviewCard, ReviewImage } from "@/components/review/ReviewParts";
import { NoSnapshot, toCard } from "@/components/review/ReviewHome";
import { ImageGallery } from "@/components/shop/ImageGallery";
import { isReviewMode } from "@/lib/review";
import { getReviewCatalog, reviewImageUrl } from "@/lib/review-catalog";

export const metadata: Metadata = { title: "Jewelry", robots: { index: false, follow: false } };

/** Pre-render every product of the snapshot at build time (no runtime data source needed). */
export async function generateStaticParams() {
  const catalog = await getReviewCatalog();
  return (catalog?.products ?? []).map((p) => ({ handle: p.handle }));
}

const ROLE_TEXT: Record<string, string> = { "product-shot": "on its own", "model-shot": "worn", "studio-render": "studio image" };

export default async function ReviewProductPage({ params }: { params: Promise<{ handle: string }> }) {
  if (!isReviewMode()) notFound();
  const { handle } = await params;
  const catalog = await getReviewCatalog();
  if (!catalog) return <NoSnapshot />;
  const p = catalog.products.find((x) => x.handle === handle);
  if (!p) notFound();
  const photos = p.photos.map((ph, i) => ({ ph, full: reviewImageUrl(ph, "full"), thumb: reviewImageUrl(ph, "thumb"), alt: `${p.title} - photo ${i + 1} of ${p.photos.length}, ${ROLE_TEXT[ph.role] ?? "photo"}` }));
  const allImages = photos.every((x) => x.full && x.thumb);
  const related = [...catalog.products.filter((x) => x.category === p.category && x.handle !== p.handle), ...catalog.products.filter((x) => x.category !== p.category)].slice(0, 4);
  const shows = [...new Set(p.photos.map((ph) => ROLE_TEXT[ph.role]).filter(Boolean))];

  return (
    <div className="mx-auto max-w-7xl px-4 sm:px-6 pt-8 pb-20">
      <nav aria-label="Breadcrumb" className="text-xs text-muted">
        <Link href="/collection" className="hover:text-brand">Collection</Link>
        <span aria-hidden> / </span>
        <Link href={`/collection?category=${p.category.toLowerCase()}`} className="hover:text-brand">{p.category}</Link>
        <span aria-hidden> / </span>
        <span className="text-ink">{p.title}</span>
      </nav>
      <div className="mt-6 grid gap-8 lg:gap-12 lg:grid-cols-2">
        <div>
          {allImages ? (
            <ImageGallery title={p.title} images={photos.map((x) => ({ key: x.ph.id, src: x.full!, large: x.full!, thumb: x.thumb!, alt: x.alt }))} />
          ) : (
            <>
              <ReviewImage src={null} alt={p.title} className="aspect-square w-full rounded-sm tile" />
              <p className="mt-2 text-xs text-muted">{p.photos.length} {p.photos.length === 1 ? "photo" : "photos"} prepared ({shows.join(" and ")}) - shown once sharing is approved.</p>
            </>
          )}
        </div>
        <div className="min-w-0">
          <p className="eyebrow text-brand">{p.category}</p>
          <h1 className="mt-2 text-3xl sm:text-4xl leading-tight break-words">{p.title}</h1>
          <p className="mt-1 text-xs text-muted">Working title - the final name will follow.</p>
          <p className="mt-5 text-sm text-muted leading-relaxed max-w-prose">
            {shows.length ? `Shown ${shows.join(" and ")}. ` : ""}Metal, finish, stones, sizes and care details will be added once confirmed.
          </p>
          <div className="mt-6 border border-line bg-blush-tint p-4 text-sm">
            <p className="font-medium">Price and availability to be confirmed</p>
            <p className="mt-1 text-xs text-muted">Ordering is switched off in this client review preview.</p>
          </div>
          <button type="button" disabled className="btn-primary mt-6 w-full px-6 py-4 disabled:cursor-not-allowed disabled:opacity-60">
            Add to bag (switched off in preview)
          </button>
        </div>
      </div>
      {related.length > 0 && (
        <section className="mt-20" aria-labelledby="related-heading">
          <h2 id="related-heading" className="text-2xl">More pieces</h2>
          <ul className="mt-6 grid grid-cols-2 lg:grid-cols-4 gap-x-4 gap-y-8 sm:gap-x-6">
            {related.map((r) => (
              <li key={r.handle}>
                <ReviewCard p={toCard(r)} />
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
