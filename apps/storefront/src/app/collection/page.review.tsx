import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { ReviewCollection } from "@/components/review/ReviewCollection";
import { NoSnapshot, toCard } from "@/components/review/ReviewHome";
import { isReviewMode } from "@/lib/review";
import { getReviewCatalog } from "@/lib/review-catalog";

export const metadata: Metadata = { title: "The collection", robots: { index: false, follow: false } };

export default async function ReviewCollectionPage() {
  if (!isReviewMode()) notFound();
  const catalog = await getReviewCatalog();
  if (!catalog) return <NoSnapshot />;
  return (
    <div className="mx-auto max-w-7xl px-4 sm:px-6 pt-8 pb-20">
      <p className="eyebrow text-brand">The collection</p>
      <h1 className="mt-2 text-3xl sm:text-4xl">All jewelry</h1>
      <p className="mt-2 text-sm text-muted max-w-2xl">Names and descriptions are working versions for review. Prices will be added once confirmed.</p>
      <div className="mt-8">
        <Suspense fallback={<div className="h-64 bg-sand animate-pulse" />}>
          <ReviewCollection products={catalog.products.map(toCard)} />
        </Suspense>
      </div>
    </div>
  );
}
