/**
 * CLIENT TEST CATALOG request rules (first real client products, isolated M2 test data).
 * Used by `src/proxy.ts` before any page renders and by the pages themselves.
 *
 * Layers (all must allow, otherwise a genuine 404):
 * 1. Build time: the pages are `*.client.tsx` files, compiled only in `next dev` or a local build
 *    with ENABLE_CLIENT_TEST_CATALOG=true (next.config.ts refuses that flag on hosting platforms).
 * 2. Proxy: production servers need the explicit flag AND a loopback Host / X-Forwarded-Host.
 * 3. Pages: the Medusa backend URL must be a loopback address, and only products labelled
 *    `client_catalog` + `test_only` are shown.
 *
 * Pure functions, no Next.js imports (unit-tested; Proxy is part of every production build).
 */

export const CLIENT_BASE = "/test/client";
/** Synthetic photo-personalisation fixtures (local testing only). */
export const PERSONALISE_BASE = "/test/personalise";
export const PHOTO_HANDLE_RE = /^test-photo-[a-z0-9-]{3,40}$/;
/** Stable client handles = lower-case GS ids, e.g. "gs-ear-003". */
export const CLIENT_HANDLE_RE = /^gs-(ear|nck|brc|rng|acc|set|oth)-\d{3}$/;
/** SKUs of client test listings: "<GS id>-T<n>". */
export const CLIENT_TEST_SKU_RE = /^GS-(EAR|NCK|BRC|RNG|ACC|SET|OTH)-\d{3}-T\d+$/;

const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]", "::1"]);

export type ClientRouteDecision =
  | { action: "allow" }
  | { action: "check-handle"; handle: string }
  | { action: "check-photo-handle"; handle: string }
  | { action: "not-found"; reason: string };

/** `next dev`: yes. Production server: only with ENABLE_CLIENT_TEST_CATALOG=true and a loopback host. */
export function clientTestAllowed(env: { NODE_ENV?: string; ENABLE_CLIENT_TEST_CATALOG?: string }, hostname: string): boolean {
  if (env.NODE_ENV !== "production") return true;
  return env.ENABLE_CLIENT_TEST_CATALOG === "true" && LOOPBACK.has(hostname.toLowerCase());
}

/** Is this build allowed to contain/serve the client test pages at all (server-side page check)? */
export function clientTestEnabled(env: { NODE_ENV?: string; ENABLE_CLIENT_TEST_CATALOG?: string } = process.env): boolean {
  return env.NODE_ENV !== "production" || env.ENABLE_CLIENT_TEST_CATALOG === "true";
}

/** The test catalog may only talk to a backend on this machine (the isolated test backend). */
export function isLoopbackBackend(url: string | undefined): boolean {
  try {
    const u = new URL(url ?? "");
    return (u.protocol === "http:" || u.protocol === "https:") && LOOPBACK.has(u.hostname.toLowerCase());
  } catch {
    return false;
  }
}

/** Decide what to do with a /test request path (already URL-decoded by Next.js). */
export function clientRouteDecision(pathname: string): ClientRouteDecision {
  const path = pathname.length > 1 && pathname.endsWith("/") ? pathname.slice(0, -1) : pathname;
  if (path === CLIENT_BASE || path === PERSONALISE_BASE) return { action: "allow" };
  const parts = path.split("/"); // ["", "test", "client" | "personalise", handle]
  if (parts.length === 4 && parts[1] === "test" && parts[2] === "personalise") {
    return PHOTO_HANDLE_RE.test(parts[3]!) ? { action: "check-photo-handle", handle: parts[3]! } : { action: "not-found", reason: "malformed personalised product handle" };
  }
  if (parts.length === 4 && parts[1] === "test" && parts[2] === "client") {
    return CLIENT_HANDLE_RE.test(parts[3]!) ? { action: "check-handle", handle: parts[3]! } : { action: "not-found", reason: "malformed product handle" };
  }
  return { action: "not-found", reason: "unknown test path" };
}

export const clientProductPath = (handle: string) => `${CLIENT_BASE}/${handle}`;
export const personaliseProductPath = (handle: string) => `${PERSONALISE_BASE}/${handle}`;

/** A cart/order line for a client test listing (server-written SKU, not client metadata). */
export const isClientTestLine = (line: { variant_sku?: string | null }) => CLIENT_TEST_SKU_RE.test(line.variant_sku ?? "");
