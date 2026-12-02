import type { MetadataRoute } from "next";
import { getDesigns } from "@/lib/designs";
import { isReviewMode } from "@/lib/review";
import { siteUrl, sitemapEntries } from "@/lib/site";

/**
 * /sitemap.xml - public pages only (homepage + published personalised designs).
 * Empty in the client review preview and whenever NEXT_PUBLIC_SITE_URL is not set, so no
 * non-public host or test-only product can ever be listed.
 */
export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const base = siteUrl();
  if (isReviewMode() || !base) return [];
  return sitemapEntries(await getDesigns(), base);
}
