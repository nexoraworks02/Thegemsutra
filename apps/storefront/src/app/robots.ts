import type { MetadataRoute } from "next";
import { NOINDEX_PREFIXES, siteUrl } from "@/lib/site";

/**
 * robots.txt. Commerce steps, internal and local-only pages are never crawled; developer-only
 * (/dev), DEMO (/demo) and test (/test) pages do not even exist in a normal production build.
 * The client review preview disallows everything (it is also behind authentication - robots
 * rules are not protection).
 */
export default function robots(): MetadataRoute.Robots {
  if (process.env.REVIEW_MODE === "true") return { rules: { userAgent: "*", disallow: "/" } };
  const base = siteUrl();
  return {
    rules: { userAgent: "*", allow: "/", disallow: [...NOINDEX_PREFIXES] },
    ...(base ? { sitemap: new URL("/sitemap.xml", base).toString(), host: base.origin } : {}),
  };
}
