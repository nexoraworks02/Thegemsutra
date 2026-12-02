import { NextResponse, type NextRequest } from "next/server";
import { clientRouteDecision, clientTestAllowed, isLoopbackBackend } from "@/lib/client-guard";
import { demoAllowed, demoRouteDecision, requestHostname } from "@/lib/demo-guard";

/**
 * Runs only for /demo/* and /test/* (see matcher).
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

export async function proxy(request: NextRequest) {
  const host = requestHostname(request.headers.get("host"), request.headers.get("x-forwarded-host"));
  const path = request.nextUrl.pathname;
  if (path === "/test" || path.startsWith("/test/")) {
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
  matcher: ["/demo", "/demo/:path*", "/test", "/test/:path*"],
};
