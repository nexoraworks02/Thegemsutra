import Link from "next/link";

/** Shown on every page of the client review preview. */
export function ReviewBanner() {
  return (
    <div role="note" className="bg-ink text-white">
      <div className="mx-auto max-w-7xl px-4 sm:px-6 py-2 text-[12px] leading-snug flex flex-wrap items-center gap-x-3 gap-y-1">
        <span className="eyebrow text-blush">Client review preview</span>
        <span>For design and content review only. Product names and descriptions are provisional; prices, ordering and checkout are switched off.</span>
      </div>
    </div>
  );
}

/** A photo, or a clearly labelled placeholder while photo sharing is not yet approved. */
export function ReviewImage({ src, alt, className = "", contain = true }: { src: string | null; alt: string; className?: string; contain?: boolean }) {
  if (!src) {
    return (
      <div className={`grid place-items-center bg-blush-tint text-center ${className}`} role="img" aria-label={`${alt} - photo pending approval`}>
        <span className="px-3 text-[11px] leading-snug text-muted">
          <span className="block font-serif text-base text-brand">Photo</span>
          pending sharing approval
        </span>
      </div>
    );
  }
  // eslint-disable-next-line @next/next/no-img-element -- static review assets
  return <img src={src} alt={alt} loading="lazy" className={`${contain ? "object-contain bg-paper" : "object-cover"} ${className}`} />;
}

export interface ReviewCardData {
  handle: string;
  title: string;
  category: string;
  image: string | null;
}

export function ReviewCard({ p }: { p: ReviewCardData }) {
  return (
    <Link href={`/collection/${p.handle}`} className="group block">
      <div className="relative aspect-square overflow-hidden rounded-sm tile transition-shadow duration-300 group-hover:shadow-soft">
        <ReviewImage src={p.image} alt={p.title} className="h-full w-full transition-transform duration-500 group-hover:scale-[1.03]" />
      </div>
      <p className="mt-3 eyebrow text-[10px] text-muted">{p.category}</p>
      <h3 className="mt-1 font-serif text-base sm:text-lg leading-snug group-hover:text-brand transition-colors">{p.title}</h3>
      <p className="mt-1 text-xs text-muted">Price to be confirmed</p>
    </Link>
  );
}
