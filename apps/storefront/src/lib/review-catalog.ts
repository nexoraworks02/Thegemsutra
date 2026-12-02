import { readFileSync } from "node:fs";
import path from "node:path";
import { cacheLife } from "next/cache";
import { isReviewMode } from "./review";
import { parseReviewCatalog, type ReviewCatalog } from "./review-shared";

export * from "./review-shared";

/**
 * Build-time catalog snapshot for the client review preview (no backend at runtime).
 *
 * Source, in order: REVIEW_CATALOG_B64 (base64 JSON, set as a Vercel environment variable) or the
 * git-ignored file apps/storefront/review-data/catalog.json (local builds). Created from the private
 * asset vault by `node scripts/review-snapshot.mjs`. Contains provisional titles, categories and
 * photo ids only - no prices, stock, paths or client file names.
 *
 * Photos: REVIEW_IMAGE_BASE (e.g. "/review-assets" when the authorised derivatives are bundled into
 * the protected deployment). Empty/unset = every photo is a "pending approval" placeholder.
 */
export async function getReviewCatalog(): Promise<ReviewCatalog | null> {
  "use cache";
  cacheLife("max");
  if (!isReviewMode()) return null;
  try {
    const b64 = process.env.REVIEW_CATALOG_B64?.trim();
    const text = b64 ? Buffer.from(b64, "base64").toString("utf8") : readFileSync(path.join(process.cwd(), "review-data", "catalog.json"), "utf8");
    return parseReviewCatalog(JSON.parse(text));
  } catch {
    return null;
  }
}

