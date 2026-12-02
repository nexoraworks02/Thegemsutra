import type { Metadata } from "next";
import Link from "next/link";
import { isReviewMode } from "@/lib/review";

export const metadata: Metadata = { title: "Page not found", robots: { index: false, follow: false } };

/** Branded 404 (real HTTP 404 status). Offers a way back into the shop instead of a dead end. */
export default function NotFound() {
  const review = isReviewMode();
  return (
    <div className="mx-auto max-w-2xl px-4 sm:px-6 py-24 text-center">
      <p className="eyebrow text-brand">Error 404</p>
      <h1 className="mt-3 text-3xl sm:text-4xl">This page could not be found</h1>
      <p className="mt-4 text-muted leading-relaxed">The link may be out of date, or the piece may no longer be available.</p>
      <div className="mt-8 flex flex-wrap justify-center gap-3">
        <Link href={review ? "/collection" : "/#collection"} className="btn-primary px-7 py-3.5">
          {review ? "Browse the collection" : "Shop the collection"}
        </Link>
        <Link href="/" className="btn-secondary px-7 py-3.5">Go to the homepage</Link>
      </div>
    </div>
  );
}
