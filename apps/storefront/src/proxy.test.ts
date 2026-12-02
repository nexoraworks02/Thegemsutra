import { NextRequest } from "next/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { proxy } from "./proxy";

/*
 * The Proxy decides demo 404s before rendering. A rewrite to /_demo-not-found (a path
 * with no route) is how Next.js serves the normal not-found page with status 404.
 */
const req = (url: string, headers: Record<string, string> = {}) =>
  new NextRequest(new URL(url), { headers: { host: new URL(url).host, ...headers } });
const rewrittenTo = (res: Response) => res.headers.get("x-middleware-rewrite");
const passedThrough = (res: Response) => res.headers.get("x-middleware-next") === "1";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("proxy", () => {
  it("passes valid pages through", async () => {
    for (const u of ["http://localhost:3000/demo/catalog", "http://localhost:3000/demo/catalog/rings"]) {
      expect(passedThrough(await proxy(req(u))), u).toBe(true);
    }
  });

  it("rewrites invalid categories and malformed slugs to the 404 route without any lookup", async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);
    for (const u of ["/demo/catalog/bracelets", "/demo/catalog/item/no-such-product", "/demo/catalog/item/..%2F..%2Fetc", "/demo", "/demo/catalog/rings/extra"]) {
      const res = await proxy(req(`http://localhost:3000${u}`));
      expect(rewrittenTo(res), u).toMatch(/\/_demo-not-found$/);
      expect(res.headers.get("x-robots-tag")).toMatch(/noindex/);
    }
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("asks the image service whether a well-formed slug exists", async () => {
    const slug = "demo-rng-002-blue-marquise-cluster-ring";
    vi.stubGlobal("fetch", vi.fn(async () => new Response(null, { status: 404 })));
    expect(rewrittenTo(await proxy(req(`http://localhost:3000/demo/catalog/item/${slug}`)))).toMatch(/\/_demo-not-found$/);

    const ok = vi.fn(async () => new Response(null, { status: 204 }));
    vi.stubGlobal("fetch", ok);
    expect(passedThrough(await proxy(req(`http://localhost:3000/demo/catalog/item/${slug}`)))).toBe(true);
    expect(String((ok.mock.calls[0] as unknown[])[0])).toMatch(new RegExp(`/catalog/exists/${slug}$`));
  });

  it("lets the page explain when the image service is unreachable", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("ECONNREFUSED"); }));
    expect(passedThrough(await proxy(req("http://localhost:3000/demo/catalog/item/demo-rng-001-blue")))).toBe(true);
  });

  it("in production: 404 without the explicit flag, and 404 on a public host even with it", async () => {
    vi.stubEnv("NODE_ENV", "production");
    expect(rewrittenTo(await proxy(req("http://localhost:3000/demo/catalog")))).toMatch(/_demo-not-found/);
    vi.stubEnv("ENABLE_DEMO_CATALOG", "true");
    expect(rewrittenTo(await proxy(req("https://thegemsutra.com/demo/catalog")))).toMatch(/_demo-not-found/);
    expect(passedThrough(await proxy(req("http://localhost:3000/demo/catalog")))).toBe(true);
    // The URL says localhost but the browser asked for a public host (Host / X-Forwarded-Host): refused.
    expect(rewrittenTo(await proxy(req("http://localhost:3000/demo/catalog", { host: "shop.example.com" })))).toMatch(/_demo-not-found/);
    expect(rewrittenTo(await proxy(req("http://localhost:3000/demo/catalog", { "x-forwarded-host": "thegemsutra.com" })))).toMatch(/_demo-not-found/);
  });
});

describe("proxy: client test catalog (/test)", () => {
  it("passes the collection and existing product pages through in development, with noindex", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ products: [{ handle: "gs-ear-003", metadata: { client_catalog: true, test_only: true } }] })));
    for (const u of ["http://localhost:3001/test/client", "http://127.0.0.1:3001/test/client/gs-ear-003"]) {
      const res = await proxy(req(u));
      expect(passedThrough(res), u).toBe(true);
      expect(res.headers.get("x-robots-tag")).toMatch(/noindex/);
    }
  });

  it("returns a genuine 404 for malformed handles and unknown /test paths, without any lookup", async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);
    for (const u of ["/test", "/test/client/GS-EAR-003", "/test/client/..%2F..%2Fetc", "/test/client/gs-ear-003/x", "/test/other"]) {
      expect(rewrittenTo(await proxy(req(`http://localhost:3001${u}`))), u).toMatch(/_demo-not-found$/);
    }
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("well-formed handles that are not labelled client test listings get a genuine 404", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ products: [] })));
    expect(rewrittenTo(await proxy(req("http://localhost:3001/test/client/gs-ear-999")))).toMatch(/_demo-not-found$/);
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ products: [{ handle: "gs-ear-003", metadata: { demo: true } }] })));
    expect(rewrittenTo(await proxy(req("http://localhost:3001/test/client/gs-ear-003")))).toMatch(/_demo-not-found$/);
    vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("down"); }));
    expect(passedThrough(await proxy(req("http://localhost:3001/test/client/gs-ear-003"))), "unreachable backend: page explains").toBe(true);
  });

  it("production: 404 without the local flag, and 404 for a public host even with it", async () => {
    vi.stubEnv("NODE_ENV", "production");
    expect(rewrittenTo(await proxy(req("http://localhost:3000/test/client")))).toMatch(/_demo-not-found$/);
    vi.stubEnv("ENABLE_CLIENT_TEST_CATALOG", "true");
    expect(rewrittenTo(await proxy(req("http://shop.example.com/test/client")))).toMatch(/_demo-not-found$/);
    expect(rewrittenTo(await proxy(req("http://localhost:3000/test/client", { "x-forwarded-host": "shop.example.com" })))).toMatch(/_demo-not-found$/);
    expect(passedThrough(await proxy(req("http://localhost:3000/test/client")))).toBe(true);
  });

  it("the demo flag does not open the client test pages (separate switches)", async () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("ENABLE_DEMO_CATALOG", "true");
    expect(rewrittenTo(await proxy(req("http://localhost:3000/test/client")))).toMatch(/_demo-not-found$/);
  });
});

describe("proxy: photo-personalisation test pages", () => {
  it("existing fixture passes; unknown handle (backend 404) and malformed handles get a genuine 404", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 200 })));
    expect(passedThrough(await proxy(req("http://localhost:3001/test/personalise/test-photo-name-necklace")))).toBe(true);
    expect(passedThrough(await proxy(req("http://localhost:3001/test/personalise")))).toBe(true);
    vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 404 })));
    expect(rewrittenTo(await proxy(req("http://localhost:3001/test/personalise/test-photo-nope-x")))).toMatch(/_demo-not-found$/);
    expect(rewrittenTo(await proxy(req("http://localhost:3001/test/personalise/gs-nck-002")))).toMatch(/_demo-not-found$/);
  });
  it("production: 404 without the local flag", async () => {
    vi.stubEnv("NODE_ENV", "production");
    expect(rewrittenTo(await proxy(req("http://localhost:3000/test/personalise/test-photo-name-necklace")))).toMatch(/_demo-not-found$/);
  });
});

describe("proxy: client review preview builds", () => {
  const auth = (u: string, p: string) => ({ authorization: `Basic ${Buffer.from(`${u}:${p}`).toString("base64")}` });
  const setReview = async (configured = true) => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("REVIEW_MODE", "true");
    if (configured) {
      vi.stubEnv("REVIEW_ACCESS_USER", "client");
      vi.stubEnv("REVIEW_ACCESS_PASSWORD_SHA256", (await import("node:crypto")).createHash("sha256").update("s3cret-pass").digest("hex"));
    } else {
      vi.stubEnv("REVIEW_ACCESS_USER", "");
      vi.stubEnv("REVIEW_ACCESS_PASSWORD_SHA256", "");
    }
  };
  it("refuses everyone (503) when access is not configured", async () => {
    await setReview(false);
    const res = await proxy(req("https://preview.example/collection", auth("client", "s3cret-pass")));
    expect(res.status).toBe(503);
  });
  it("asks for credentials (401) on every page and photo without them", async () => {
    await setReview();
    for (const u of ["/", "/collection", "/collection/gs-ear-003", "/review-assets/ph_0123456789abcdef/w800-0123456789.webp"]) {
      const res = await proxy(req(`https://preview.example${u}`));
      expect(res.status, u).toBe(401);
      expect(res.headers.get("www-authenticate")).toMatch(/Basic/);
    }
    expect((await proxy(req("https://preview.example/", auth("client", "wrong")))).status).toBe(401);
  });
  it("passes authorised requests with noindex, and switches off commerce / test / demo routes", async () => {
    await setReview();
    const ok = await proxy(req("https://preview.example/collection", auth("client", "s3cret-pass")));
    expect(passedThrough(ok)).toBe(true);
    expect(ok.headers.get("x-robots-tag")).toMatch(/noindex/);
    for (const u of ["/cart", "/checkout", "/order/x", "/products/JS0001/twin-hearts-birthstone-ring", "/api/revalidate", "/test/client", "/demo/catalog"]) {
      expect(rewrittenTo(await proxy(req(`https://preview.example${u}`, auth("client", "s3cret-pass")))), u).toMatch(/\/review-unavailable$/);
    }
  });
  it("non-review builds: ordinary pages pass straight through, /test and /demo rules unchanged", async () => {
    vi.stubEnv("NODE_ENV", "production");
    expect(passedThrough(await proxy(req("http://localhost:3000/")))).toBe(true);
    expect(passedThrough(await proxy(req("http://localhost:3000/cart")))).toBe(true);
    expect(rewrittenTo(await proxy(req("http://localhost:3000/test/client")))).toMatch(/_demo-not-found$/);
  });
});

describe("proxy: review snapshot product handles", () => {
  it("unknown products get a genuine 404; known products pass", async () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("REVIEW_MODE", "true");
    vi.stubEnv("REVIEW_ACCESS_USER", "client");
    vi.stubEnv("REVIEW_ACCESS_PASSWORD_SHA256", (await import("node:crypto")).createHash("sha256").update("pw-123456").digest("hex"));
    vi.stubEnv("REVIEW_CATALOG_B64", Buffer.from(JSON.stringify({ products: [{ handle: "gs-ear-003" }] })).toString("base64"));
    vi.resetModules();
    const { proxy: fresh } = await import("./proxy");
    const h = { authorization: `Basic ${Buffer.from("client:pw-123456").toString("base64")}` };
    expect(passedThrough(await fresh(req("https://preview.example/collection/gs-ear-003", h)))).toBe(true);
    expect(rewrittenTo(await fresh(req("https://preview.example/collection/gs-nope-001", h)))).toMatch(/_demo-not-found$/);
    expect(rewrittenTo(await fresh(req("https://preview.example/collection/..%2Fetc", h)))).toMatch(/_demo-not-found$/);
  });
});
