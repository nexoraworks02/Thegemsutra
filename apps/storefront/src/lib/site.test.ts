import { describe, expect, it } from "vitest";
import { isIndexablePath, jsonLd, sitemapEntries, siteUrl } from "./site";

describe("siteUrl", () => {
  it("is null when unset or blank (local builds, review preview)", () => {
    expect(siteUrl({})).toBeNull();
    expect(siteUrl({ NEXT_PUBLIC_SITE_URL: "  " })).toBeNull();
  });
  it("accepts https and reduces to the origin", () => {
    expect(siteUrl({ NEXT_PUBLIC_SITE_URL: "https://shop.example.com/some/path?x=1" })?.toString()).toBe("https://shop.example.com/");
  });
  it("rejects plain http except on localhost, and junk", () => {
    expect(siteUrl({ NEXT_PUBLIC_SITE_URL: "http://shop.example.com" })).toBeNull();
    expect(siteUrl({ NEXT_PUBLIC_SITE_URL: "http://localhost:3000" })?.toString()).toBe("http://localhost:3000/");
    expect(siteUrl({ NEXT_PUBLIC_SITE_URL: "javascript:alert(1)" })).toBeNull();
    expect(siteUrl({ NEXT_PUBLIC_SITE_URL: "not a url" })).toBeNull();
  });
});

describe("isIndexablePath", () => {
  it("allows the homepage and product pages", () => {
    expect(isIndexablePath("/")).toBe(true);
    expect(isIndexablePath("/products/JS0001/twin-hearts")).toBe(true);
  });
  it("blocks commerce, internal, test, demo and review-only paths", () => {
    for (const p of ["/cart", "/checkout", "/order/123", "/api/x", "/demo/products/a", "/dev/x", "/test/products/a", "/collection", "/collection/rings", "/review-unavailable"]) {
      expect(isIndexablePath(p), p).toBe(false);
    }
  });
  it("does not over-match similar prefixes", () => {
    expect(isIndexablePath("/cartier")).toBe(true);
    expect(isIndexablePath("/collections-guide")).toBe(true);
  });
});

describe("sitemapEntries", () => {
  const base = new URL("https://shop.example.com");
  it("lists the homepage and valid designs only", () => {
    const urls = sitemapEntries(
      [
        { styleCode: "JS0001", slug: "twin-hearts" },
        { styleCode: "bad code", slug: "x" },
        { styleCode: "JS0002", slug: "../../test/x" },
      ],
      base,
    ).map((e) => e.url);
    expect(urls).toEqual(["https://shop.example.com/", "https://shop.example.com/products/JS0001/twin-hearts"]);
  });
  it("never includes test, demo or collection URLs", () => {
    const urls = sitemapEntries([{ styleCode: "JS0001", slug: "a" }], base).map((e) => e.url);
    expect(urls.some((u) => /\/(test|demo|collection|cart|checkout)/.test(u))).toBe(false);
  });
});

describe("jsonLd", () => {
  it("escapes < so a value cannot close the script tag", () => {
    const out = jsonLd({ name: "</script><script>alert(1)</script>" });
    expect(out).not.toContain("<");
    expect(JSON.parse(out).name).toBe("</script><script>alert(1)</script>");
  });
});
