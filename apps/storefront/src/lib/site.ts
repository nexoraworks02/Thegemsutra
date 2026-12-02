/**
 * Public site URL and indexing rules (pure; unit-tested).
 *
 * NEXT_PUBLIC_SITE_URL = the public origin of the live store (e.g. https://thegemsutra.com). It is
 * deliberately NOT set for local builds or the client review preview: without it there are no
 * canonical URLs, no sitemap entries and no absolute social URLs, so nothing can point search
 * engines at a non-public host.
 */

export function siteUrl(env: Record<string, string | undefined> = process.env): URL | null {
  const raw = env.NEXT_PUBLIC_SITE_URL?.trim();
  if (!raw) return null;
  try {
    const u = new URL(raw);
    const local = u.hostname === "localhost" || u.hostname === "127.0.0.1";
    if (u.protocol !== "https:" && !(local && u.protocol === "http:")) return null;
    return new URL(u.origin);
  } catch {
    return null;
  }
}

/** Never indexed and never listed in the sitemap (commerce steps, internal and local-only pages). */
export const NOINDEX_PREFIXES = ["/cart", "/checkout", "/order/", "/api/", "/demo/", "/dev/", "/test/", "/collection", "/review-unavailable"] as const;

export const isIndexablePath = (path: string) =>
  !NOINDEX_PREFIXES.some((p) => {
    const base = p.replace(/\/$/, "");
    return path === base || path.startsWith(`${base}/`);
  });

export interface SitemapEntry {
  url: string;
  changeFrequency?: "daily" | "weekly" | "monthly";
  priority?: number;
}

/**
 * Sitemap = the homepage + published personalised designs. Test-only client products, the DEMO
 * catalog and the review-only collection are never included (and their paths are filtered again).
 */
export function sitemapEntries(designs: { styleCode: string; slug: string }[], base: URL): SitemapEntry[] {
  const entries: SitemapEntry[] = [{ url: new URL("/", base).toString(), changeFrequency: "weekly", priority: 1 }];
  for (const d of designs) {
    if (!/^[A-Z0-9]{3,20}$/.test(d.styleCode) || !/^[a-z0-9-]{1,120}$/.test(d.slug)) continue;
    const path = `/products/${d.styleCode}/${d.slug}`;
    if (isIndexablePath(path)) entries.push({ url: new URL(path, base).toString(), changeFrequency: "weekly", priority: 0.8 });
  }
  return entries;
}

/** Safe JSON-LD for a <script> tag (no "</script>" breakout). */
export const jsonLd = (data: unknown) => JSON.stringify(data).replace(/</g, "\\u003c");
