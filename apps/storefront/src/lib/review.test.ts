import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { checkReviewAccess, isReviewMode, parseBasicAuth, reviewBlockedPath } from "./review";
import { parseReviewCatalog, reviewImageUrl } from "./review-shared";

/* Synthetic credentials and catalog only. */
const env = { REVIEW_ACCESS_USER: "client", REVIEW_ACCESS_PASSWORD_SHA256: createHash("sha256").update("correct horse").digest("hex") };
const basic = (u: string, p: string) => `Basic ${Buffer.from(`${u}:${p}`).toString("base64")}`;

describe("review access (fail closed)", () => {
  it("accepts only the configured user + password", async () => {
    expect(await checkReviewAccess(env, basic("client", "correct horse"))).toBe("ok");
    expect(await checkReviewAccess(env, basic("client", "wrong"))).toBe("denied");
    expect(await checkReviewAccess(env, basic("other", "correct horse"))).toBe("denied");
    expect(await checkReviewAccess(env, null)).toBe("denied");
    expect(await checkReviewAccess(env, "Bearer abc")).toBe("denied");
  });
  it("refuses everyone when not configured or misconfigured", async () => {
    expect(await checkReviewAccess({}, basic("client", "correct horse"))).toBe("not-configured");
    expect(await checkReviewAccess({ REVIEW_ACCESS_USER: "client", REVIEW_ACCESS_PASSWORD_SHA256: "plaintext-password" }, basic("client", "plaintext-password"))).toBe("not-configured");
  });
  it("parses Basic headers defensively", () => {
    expect(parseBasicAuth(basic("a", "b:c"))).toEqual({ user: "a", password: "b:c" });
    expect(parseBasicAuth("Basic !!!")).toBeNull();
    expect(parseBasicAuth(`Basic ${Buffer.from("nouser").toString("base64")}`)).toBeNull();
  });
  it("review mode only with the exact flag", () => {
    expect(isReviewMode({ REVIEW_MODE: "true" })).toBe(true);
    expect(isReviewMode({ REVIEW_MODE: "1" })).toBe(false);
    expect(isReviewMode({})).toBe(false);
  });
});

describe("review route rules", () => {
  it("switches off commerce, the designer, API and local test pages", () => {
    for (const p of ["/cart", "/checkout", "/order/abc", "/products/JS0001/x", "/api/revalidate", "/test/client", "/test/personalise/x", "/demo/catalog", "/dev/try-on"]) expect(reviewBlockedPath(p), p).toBe(true);
    for (const p of ["/", "/collection", "/collection/gs-ear-003", "/review-assets/ph_0123456789abcdef/w800-0123456789.webp", "/cartography"]) expect(reviewBlockedPath(p), p).toBe(false);
  });
});

describe("review catalog snapshot", () => {
  const good = {
    schema: "thegemsutra.review-catalog",
    version: 1,
    generatedAt: "2026-12-02T00:00:00Z",
    products: [{ handle: "gs-ear-003", gsId: "GS-EAR-003", title: "Test earrings", category: "Earrings", photos: [{ id: "ph_0123456789abcdef", role: "product-shot", width: 1080, height: 1080, full: "w1080-0123456789.webp", thumb: "w800-abcdef0123.webp" }] }],
    personalisedDesigns: [{ styleCode: "JS0001", name: "Ring", image: "JS0001.webp" }],
  };
  it("accepts a clean snapshot", () => {
    expect(parseReviewCatalog(good)?.products).toHaveLength(1);
  });
  it("rejects paths, client file names, prices and malformed ids", () => {
    const bad = (mut: (c: typeof good) => unknown) => parseReviewCatalog(mut(JSON.parse(JSON.stringify(good))));
    expect(bad((c) => ((c.products[0]!.title = "C:\\Users\\x\\photo"), c))).toBeNull();
    expect(bad((c) => ((c.products[0]!.photos[0]!.full = "7421.jpg.jpeg"), c))).toBeNull();
    expect(bad((c) => ({ ...c, products: [{ ...c.products[0], price: 11111 }] }))).toBeNull();
    expect(bad((c) => ((c.products[0]!.handle = "../etc"), c))).toBeNull();
    expect(bad((c) => ((c.products[0]!.photos[0]!.id = "ph_x"), c))).toBeNull();
    expect(bad((c) => ({ ...c, schema: "other" }))).toBeNull();
  });
  it("photo URLs only with an authorised base; otherwise placeholders", () => {
    const ph = good.products[0]!.photos[0]!;
    const old = process.env.REVIEW_IMAGE_BASE;
    process.env.REVIEW_IMAGE_BASE = "";
    expect(reviewImageUrl(ph, "full")).toBeNull();
    process.env.REVIEW_IMAGE_BASE = "/review-assets";
    expect(reviewImageUrl(ph, "thumb")).toBe("/review-assets/ph_0123456789abcdef/w800-abcdef0123.webp");
    process.env.REVIEW_IMAGE_BASE = "javascript:alert(1)";
    expect(reviewImageUrl(ph, "full")).toBeNull();
    process.env.REVIEW_IMAGE_BASE = "http://localhost:4100";
    expect(reviewImageUrl(ph, "full")).toBeNull();
    process.env.REVIEW_IMAGE_BASE = old;
  });
});
