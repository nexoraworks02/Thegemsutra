import type { Metadata } from "next";
import Link from "next/link";

export const metadata: Metadata = { title: "Not available in the preview", robots: { index: false, follow: false } };

/** Shown instead of cart, checkout, orders and the designer in the client review preview. */
export default function ReviewUnavailablePage() {
  return (
    <div className="mx-auto max-w-2xl px-4 sm:px-6 py-20 text-center">
      <p className="eyebrow text-brand">Client review preview</p>
      <h1 className="mt-3 text-3xl sm:text-4xl">This part of the shop is switched off</h1>
      <p className="mt-4 text-muted leading-relaxed">
        The bag, checkout, orders and the personalised designer are not available in this preview. It is for reviewing the design,
        the collection and the product pages only.
      </p>
      <Link href="/collection" className="btn-primary mt-8 px-7 py-3.5">Back to the collection</Link>
    </div>
  );
}
