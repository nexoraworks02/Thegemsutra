import Link from "next/link";
import { getReviewCatalog, reviewCategories, reviewImageUrl, reviewRingImageUrl, type ReviewProduct } from "@/lib/review-catalog";
import { ReviewCard, ReviewImage, type ReviewCardData } from "./ReviewParts";

const TRUST = ["Hand-made by our artisans", "Free delivery across Pakistan", "Cash on delivery", "30-day returns", "1-year warranty"];

export const toCard = (p: ReviewProduct): ReviewCardData => ({ handle: p.handle, title: p.title, category: p.category, image: p.photos[0] ? reviewImageUrl(p.photos[0], "thumb") : null });

/** Homepage of the client review preview (static snapshot; no backend). */
export async function ReviewHome() {
  const catalog = await getReviewCatalog();
  if (!catalog) return <NoSnapshot />;
  const worn = catalog.products.flatMap((p) => p.photos.filter((ph) => ph.role === "model-shot").map((ph) => ({ p, ph })));
  const hero = worn.find(({ p }) => p.gsId === "GS-NCK-001") ?? worn[0];
  const categories = reviewCategories(catalog).map((c) => {
    const cover = catalog.products.find((p) => p.category === c.label && p.photos[0]?.role === "product-shot") ?? catalog.products.find((p) => p.category === c.label);
    return { ...c, image: cover?.photos[0] ? reviewImageUrl(cover.photos[0], "thumb") : null };
  });
  const featured = catalog.products.filter((p) => p.photos.length > 1).slice(0, 8);

  return (
    <>
      <section className="mx-auto max-w-7xl px-4 sm:px-6 pt-10 pb-16 grid gap-10 lg:grid-cols-2 items-center">
        <div>
          <p className="eyebrow text-brand">Fine jewelry</p>
          <h1 className="mt-4 text-4xl sm:text-6xl leading-[1.05]">
            Jewelry that <em className="text-brand">tells your story</em>
          </h1>
          <p className="mt-6 max-w-md text-muted leading-relaxed">
            Delicate everyday pieces and personalised designs, hand-finished by our artisans and delivered across Pakistan.
          </p>
          <div className="mt-8 flex flex-wrap gap-3">
            <Link href="/collection" className="btn-primary px-7 py-3.5">Shop the collection</Link>
            <Link href="#personalised" className="btn-secondary px-7 py-3.5">Personalised designs</Link>
          </div>
        </div>
        <div className="relative">
          <ReviewImage src={hero ? reviewImageUrl(hero.ph, "full") : null} alt={hero ? `${hero.p.title}, worn` : "Featured piece"} contain={false} className="aspect-square w-full rounded-sm tile shadow-soft" />
          {hero && <p className="absolute bottom-4 left-4 bg-ivory/90 border border-line px-3 py-2 text-xs text-muted">{hero.p.title}</p>}
        </div>
      </section>

      <div className="border-y border-line bg-sand overflow-hidden" aria-label="Our promise">
        <div className="marquee-track flex w-max gap-12 py-3 text-[12px] tracking-[0.18em] uppercase">
          {[...TRUST, ...TRUST].map((t, i) => (
            <span key={i} className="flex items-center gap-12">
              {t} <span className="text-brand" aria-hidden>◆</span>
            </span>
          ))}
        </div>
      </div>

      <section className="mx-auto max-w-7xl px-4 sm:px-6 py-20" aria-labelledby="cat-heading">
        <p className="eyebrow text-brand text-center">Shop by category</p>
        <h2 id="cat-heading" className="mt-3 text-3xl sm:text-4xl text-center">Find your piece</h2>
        <ul className="mt-12 grid grid-cols-2 lg:grid-cols-4 gap-x-4 gap-y-8 sm:gap-x-6">
          {categories.map((c) => (
            <li key={c.key}>
              <Link href={`/collection?category=${c.key}`} className="group block">
                <ReviewImage src={c.image} alt={c.label} className="aspect-square w-full rounded-sm tile transition-shadow group-hover:shadow-soft" />
                <p className="mt-3 font-serif text-lg group-hover:text-brand">{c.label}</p>
                <p className="text-xs text-muted">{c.count} pieces</p>
              </Link>
            </li>
          ))}
        </ul>
      </section>

      <section className="mx-auto max-w-7xl px-4 sm:px-6" aria-labelledby="new-heading">
        <div className="flex items-end justify-between gap-4">
          <div>
            <p className="eyebrow text-brand">The collection</p>
            <h2 id="new-heading" className="mt-3 text-3xl sm:text-4xl">Pieces we love</h2>
          </div>
          <Link href="/collection" className="hidden sm:block text-sm text-brand underline underline-offset-4 hover:text-ink">View all {catalog.products.length}</Link>
        </div>
        <ul className="mt-10 grid grid-cols-2 lg:grid-cols-4 gap-x-4 gap-y-10 sm:gap-x-6">
          {featured.map((p) => (
            <li key={p.handle}>
              <ReviewCard p={toCard(p)} />
            </li>
          ))}
        </ul>
      </section>

      {catalog.personalisedDesigns.length > 0 && (
        <section id="personalised" className="mx-auto max-w-7xl px-4 sm:px-6 py-20 scroll-mt-32" aria-labelledby="pers-heading">
          <p className="eyebrow text-brand">Personalised designs</p>
          <h2 id="pers-heading" className="mt-3 text-3xl sm:text-4xl">Designed by you, made by hand</h2>
          <p role="note" className="mt-3 max-w-2xl border border-line bg-blush-tint px-3 py-2 text-xs leading-relaxed">
            <b>Development demonstration.</b> These show how personalised designs will be presented. Their metals, stones, sizes,
            engraving options and prices are not confirmed manufacturing options. The designer itself is switched off in this preview.
          </p>
          <ul className="mt-10 grid gap-x-6 gap-y-12 sm:grid-cols-2 lg:grid-cols-3">
            {catalog.personalisedDesigns.map((d) => (
              <li key={d.styleCode}>
                <ReviewImage src={reviewRingImageUrl(d.image)} alt={`${d.name} - sample design`} className="aspect-[4/3] w-full rounded-sm tile" />
                <p className="mt-3 eyebrow text-[10px] text-muted">Personalised · demonstration</p>
                <h3 className="mt-1 font-serif text-lg">{d.name}</h3>
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  );
}

export function NoSnapshot() {
  return (
    <div className="mx-auto max-w-3xl px-4 py-20">
      <div role="status" className="tile p-6">
        <h1 className="text-2xl">Review catalog not loaded</h1>
        <p className="mt-2 text-sm text-muted">This preview build has no catalog snapshot (REVIEW_CATALOG_B64 is not set). Nothing else is shown.</p>
      </div>
    </div>
  );
}
