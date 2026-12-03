import type { NextConfig } from "next";
import { PHASE_DEVELOPMENT_SERVER } from "next/constants";

/**
 * Developer-only pages (e.g. the virtual try-on prototype) are named `page.dev.tsx`.
 * They are only part of the app in `next dev`, or in a build with ENABLE_TRYON_DEMO=true.
 * In a normal production build the route does not exist, so none of its code
 * (or the MediaPipe library it imports) is compiled into the output.
 */
/** Environment variables that hosting / CI platforms set during builds. */
const DEPLOY_PLATFORM_VARS = ["VERCEL", "NETLIFY", "CF_PAGES", "RENDER", "RAILWAY_ENVIRONMENT", "FLY_APP_NAME", "K_SERVICE", "AWS_EXECUTION_ENV", "HEROKU_APP_ID", "CI"];

export default function config(phase: string): NextConfig {
  const isDev = phase === PHASE_DEVELOPMENT_SERVER;
  const devPages = isDev || process.env.ENABLE_TRYON_DEMO === "true";
  // DEMO catalog pages (`page.demo.tsx`, `layout.demo.tsx` under /demo): temporary test
  // products. Same rule, separate switch: absent from a normal production build.
  const demoCatalog = isDev || process.env.ENABLE_DEMO_CATALOG === "true";
  // CLIENT TEST catalog pages (`page.client.tsx` under /test/client): the first real client products from
  // the isolated M2 test database, with synthetic prices. Same rule, separate switch, local builds only.
  const clientTestCatalog = isDev || process.env.ENABLE_CLIENT_TEST_CATALOG === "true";
  // Both are for local machines only: a deployment build with either flag fails instead of
  // shipping those pages (a stray variable can't expose them).
  for (const flag of ["ENABLE_DEMO_CATALOG", "ENABLE_CLIENT_TEST_CATALOG"]) {
    if (!isDev && process.env[flag] === "true") {
      const platform = DEPLOY_PLATFORM_VARS.find((v) => process.env[v]);
      if (platform) throw new Error(`${flag}=true is for local builds only; refusing to build on a hosting platform (${platform} is set). Remove the variable.`);
    }
  }
  // CLIENT REVIEW PREVIEW (`page.review.tsx`: static snapshot collection, no backend, protected by Proxy).
  // Both flags must agree, and a review build may never include any local test/demo/dev pages.
  const reviewMode = process.env.REVIEW_MODE === "true";
  if (reviewMode !== (process.env.NEXT_PUBLIC_REVIEW_MODE === "true")) {
    throw new Error("REVIEW_MODE and NEXT_PUBLIC_REVIEW_MODE must both be \"true\" (or both unset).");
  }
  if (reviewMode) {
    const mixed = ["ENABLE_TRYON_DEMO", "ENABLE_DEMO_CATALOG", "ENABLE_CLIENT_TEST_CATALOG", "NEXT_PUBLIC_TEST_STOREFRONT"].filter((k) => process.env[k] === "true");
    if (mixed.length) throw new Error(`A review build cannot also enable ${mixed.join(", ")}.`);
  }
  const imageOrigin = new URL(process.env.NEXT_PUBLIC_IMAGE_URL ?? "http://localhost:4100").origin;
  // Separate build folder for the isolated M2 test storefront (NEXT_DIST_DIR=.next-m2test), so it can
  // run next to the normal dev server. Only ".next" or ".next-<name>" is accepted.
  const distDir = process.env.NEXT_DIST_DIR ?? ".next";
  if (!/^\.next(-[a-z0-9]+)?$/.test(distDir)) throw new Error(`NEXT_DIST_DIR must be ".next" or ".next-<name>", got "${distDir}".`);
  return {
    distDir,
    pageExtensions: [...(reviewMode ? ["review.tsx"] : []), ...(devPages ? ["dev.tsx"] : []), ...(demoCatalog ? ["demo.tsx"] : []), ...(clientTestCatalog ? ["client.tsx"] : []), "tsx", "ts", "jsx", "js"],
    async headers() {
      const rules = [];
      // MediaPipe Tasks Vision always sends usage metrics to Google (odml.pa.googleapis.com)
      // and has no option to turn this off. On the try-on page the browser may only
      // connect to our own origin and the image service, so that request is blocked.
      if (devPages) {
        rules.push({
          source: "/dev/:path*",
          headers: [{ key: "Content-Security-Policy", value: `connect-src 'self' ${imageOrigin} blob: data:` }],
        });
      }
      if (demoCatalog) {
        rules.push({ source: "/demo/:path*", headers: [{ key: "X-Robots-Tag", value: "noindex, nofollow" }] });
      }
      if (reviewMode) {
        rules.push({ source: "/:path*", headers: [{ key: "X-Robots-Tag", value: "noindex, nofollow, noarchive" }] });
        // Campaign film/posters sit behind the review password: browser cache only, never shared caches.
        rules.push({ source: "/media/:path*", headers: [{ key: "Cache-Control", value: "private, max-age=3600, no-transform" }] });
      }
      if (clientTestCatalog) {
        rules.push({ source: "/test/:path*", headers: [{ key: "X-Robots-Tag", value: "noindex, nofollow" }, { key: "Cache-Control", value: "no-store" }] });
      }
      return rules;
    },
    cacheComponents: true,
    partialPrefetching: true,
    // The shared engine ships TypeScript source; let Next compile it.
    transpilePackages: ["@jemsutra/design-engine"],
    turbopack: {
      rules: {
        "*.css": {
          loaders: ["@tailwindcss/turbopack"],
          as: "*.css",
        },
      },
    },
  };
}
