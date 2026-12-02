import { NextResponse, type NextRequest } from "next/server";
import { clientRouteDecision, clientTestAllowed, isLoopbackBackend } from "@/lib/client-guard";
import { demoAllowed, demoRouteDecision, requestHostname } from "@/lib/demo-guard";
import { REVIEW_UNAVAILABLE_PATH, checkReviewAccess, isReviewMode, reviewBlockedPath } from "@/lib/review";

/**
 * CLIENT REVIEW PREVIEW builds (REVIEW_MODE=true): EVERY request (pages and /review-assets photos)
 * needs the review credentials - HTTP Basic, checked against REVIEW_ACCESS_USER and the SHA-256 in
 * REVIEW_ACCESS_PASSWORD_SHA256. Not configured -> 503 for everyone (fail closed). Cart, checkout,
 * orders, the designer, API, /dev, /demo and /test are rewritten to the "switched off" page.
 *
 * All other builds: only /demo/* and /test/* are handled (everything else passes straight through).
 *
 * /test/* - CLIENT TEST catalog (real client photos, synthetic prices, isolated test data):
 * - not allowed for this request (production without ENABLE_CLIENT_TEST_CATALOG=true, or a
 *   non-loopback host) -> 404; malformed product handle or unknown path -> 404.
 *
 * /demo/* - gives the DEMO catalog genuine HTTP 404s and a second isolation layer:
 * - not allowed for this request (production without the explicit local opt-in, or a
 *   non-loopback host) -> 404;
 * - unknown category, malformed or unknown product slug -> 404.
 * The 404 is produced by rewriting to a path with no route, which renders the site's
 * normal not-found page with status 404 (the address bar keeps the requested URL).
 */
const IMAGE_URL = process.env.NEXT_PUBLIC_IMAGE_URL ?? "http://localhost:4100";
const NOT_FOUND_PATH = "/_demo-not-found";
const MEDUSA_URL = process.env.NEXT_PUBLIC_MEDUSA_URL ?? "http://localhost:9000";
const PUBLISHABLE_KEY = process.env.NEXT_PUBLIC_MEDUSA_PUBLISHABLE_KEY ?? "";

function notFound(request: NextRequest) {
  return NextResponse.rewrite(new URL(NOT_FOUND_PATH, request.url), { headers: { "X-Robots-Tag": "noindex, nofollow" } });
}

const NOINDEX = { "X-Robots-Tag": "noindex, nofollow, noarchive" };

/** Product handles in the review snapshot (from REVIEW_CATALOG_B64), for genuine 404s; null = unknown. */
let reviewHandles: Set<string> | null | undefined;
function snapshotHandles(): Set<string> | null {
  if (reviewHandles !== undefined) return reviewHandles;
  try {
    const b64 = process.env.REVIEW_CATALOG_B64?.trim();
    const products = b64 ? (JSON.parse(atob(b64)) as { products?: { handle?: string }[] }).products : undefined;
    reviewHandles = products ? new Set(products.map((x) => String(x.handle))) : null;
  } catch {
    reviewHandles = null;
  }
  return reviewHandles;
}

export async function proxy(request: NextRequest) {
  const path = request.nextUrl.pathname;
  if (isReviewMode()) {
    const access = await checkReviewAccess(process.env, request.headers.get("authorization"));
    if (access === "not-configured") {
      return new NextResponse("This review preview is not configured for access yet.", { status: 503, headers: { ...NOINDEX, "Cache-Control": "no-store", "Content-Type": "text/plain" } });
    }
    if (access === "denied") {
      return new NextResponse("Authentication required.", {
        status: 401,
        headers: { ...NOINDEX, "Cache-Control": "no-store", "Content-Type": "text/plain", "WWW-Authenticate": 'Basic realm="THEGEMSUTRA client review", charset="UTF-8"' },
      });
    }
    if (reviewBlockedPath(path)) return NextResponse.rewrite(new URL(REVIEW_UNAVAILABLE_PATH, request.url), { headers: NOINDEX });
    const m = /^\/collection\/([^/]+)\/?$/.exec(path);
    const handles = m ? snapshotHandles() : null;
    if (m && handles && !handles.has(m[1]!)) return notFound(request);
    const res = NextResponse.next();
    for (const [k, v] of Object.entries(NOINDEX)) res.headers.set(k, v);
    return res;
  }
  const isTest = path === "/test" || path.startsWith("/test/");
  const isDemo = path === "/demo" || path.startsWith("/demo/");
  if (!isTest && !isDemo) return NextResponse.next();
  const host = requestHostname(request.headers.get("host"), request.headers.get("x-forwarded-host"));
  if (isTest) {
    if (!clientTestAllowed(process.env, host)) return notFound(request);
    const decision = clientRouteDecision(path);
    if (decision.action === "not-found") return notFound(request);
    if (decision.action === "check-handle") {
      if (!isLoopbackBackend(MEDUSA_URL)) return notFound(request);
      try {
        // Tiny existence check against the (loopback) test backend: a labelled client test listing with this handle?
        const r = await fetch(`${MEDUSA_URL}/store/products?handle=${decision.handle}&fields=id,handle,+metadata`, {
          headers: { "x-publishable-api-key": PUBLISHABLE_KEY },
          cache: "no-store",
          signal: AbortSignal.timeout(1500),
        });
        if (r.ok) {
          const { products } = (await r.json()) as { products?: { handle?: string; metadata?: Record<string, unknown> | null }[] };
          const hit = products?.some((p) => p.handle === decision.handle && p.metadata?.client_catalog === true && p.metadata?.test_only === true);
          if (!hit) return notFound(request);
        }
      } catch {
        // Backend unreachable: let the page render its "test store not reachable" message.
      }
    }
    if (decision.action === "check-photo-handle") {
      if (!isLoopbackBackend(MEDUSA_URL)) return notFound(request);
      try {
        // The backend serves only eligible synthetic fixtures with a valid confirmed definition (else 404).
        const r = await fetch(`${MEDUSA_URL}/store/photo-personalisation/${decision.handle}`, {
          headers: { "x-publishable-api-key": PUBLISHABLE_KEY },
          cache: "no-store",
          signal: AbortSignal.timeout(1500),
        });
        if (r.status === 404) return notFound(request);
      } catch {
        // Backend unreachable: the page explains.
      }
    }
    const res = NextResponse.next();
    res.headers.set("X-Robots-Tag", "noindex, nofollow");
    return res;
  }
  if (!demoAllowed(process.env, host)) return notFound(request);
  const decision = demoRouteDecision(request.nextUrl.pathname);
  if (decision.action === "not-found") return notFound(request);
  if (decision.action === "check-slug") {
    try {
      // Tiny existence check (no product data); short timeout so a slow image service never blocks the page.
      const r = await fetch(`${IMAGE_URL}/catalog/exists/${decision.slug}`, { cache: "no-store", signal: AbortSignal.timeout(1500) });
      if (r.status === 404) return notFound(request);
    } catch {
      // Image service unreachable: let the page render its "No demo catalog loaded" message.
    }
  }
  return NextResponse.next();
}

export const config = {
  // Every route except Next's own static build files (needed so review builds can protect all pages
  // and /review-assets); non-review builds pass non-/demo, non-/test requests straight through.
  matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"],
};
