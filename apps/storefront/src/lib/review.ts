/**
 * CLIENT REVIEW PREVIEW mode (design and content review on a protected Vercel deployment).
 *
 * Switched on at BUILD time with both REVIEW_MODE=true (server) and NEXT_PUBLIC_REVIEW_MODE=true
 * (browser); next.config.ts refuses a build where only one is set, or where any local test/demo flag
 * is also set. In review mode:
 * - no Medusa backend, database or image service is used: the catalog comes from a build-time
 *   snapshot (src/lib/review-catalog.ts) and photos from REVIEW_IMAGE_BASE (empty = placeholders);
 * - cart, checkout, orders, the ring designer and API routes are switched off (Proxy);
 * - every request needs the review credentials (Proxy, fail-closed) and every page is noindex.
 * Pure functions only (used by Proxy, pages and unit tests).
 */

export const isReviewMode = (env: Record<string, string | undefined> = process.env) => env.REVIEW_MODE === "true";

/** Browser-side flag (inlined at build time). */
export const REVIEW_UI = process.env.NEXT_PUBLIC_REVIEW_MODE === "true";

/** Routes that do commerce or need the backend: switched off in review mode. */
export function reviewBlockedPath(pathname: string): boolean {
  return /^\/(cart|checkout|order|products|api|dev|demo|test)(\/|$)/.test(pathname);
}

/** The page shown instead of a switched-off route. */
export const REVIEW_UNAVAILABLE_PATH = "/review-unavailable";

/** Parse an HTTP Basic Authorization header (null when absent or malformed). */
export function parseBasicAuth(header: string | null): { user: string; password: string } | null {
  if (!header || !/^Basic\s+/i.test(header)) return null;
  try {
    const decoded = atob(header.replace(/^Basic\s+/i, "").trim());
    const i = decoded.indexOf(":");
    if (i < 1) return null;
    return { user: decoded.slice(0, i), password: decoded.slice(i + 1) };
  } catch {
    return null;
  }
}

const hex = (buf: ArrayBuffer) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
async function sha256Hex(text: string) {
  return hex(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)));
}
/** Length-independent comparison of two hex digests (both are SHA-256, so equal length). */
function sameDigest(a: string, b: string) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export type ReviewAccess = "ok" | "denied" | "not-configured";

/**
 * Check review credentials. The password is never stored: REVIEW_ACCESS_PASSWORD_SHA256 holds the
 * hex SHA-256 of it. Missing configuration = "not-configured" (the site then refuses everyone).
 */
export async function checkReviewAccess(env: Record<string, string | undefined>, header: string | null): Promise<ReviewAccess> {
  const user = env.REVIEW_ACCESS_USER?.trim();
  const hash = env.REVIEW_ACCESS_PASSWORD_SHA256?.trim().toLowerCase();
  if (!user || !hash || !/^[0-9a-f]{64}$/.test(hash)) return "not-configured";
  const creds = parseBasicAuth(header);
  if (!creds) return "denied";
  const [u1, u2] = await Promise.all([sha256Hex(creds.user), sha256Hex(user)]);
  const okUser = sameDigest(u1, u2);
  const okPass = sameDigest(await sha256Hex(creds.password), hash);
  return okUser && okPass ? "ok" : "denied";
}
