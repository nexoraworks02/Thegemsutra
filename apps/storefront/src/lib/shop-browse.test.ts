import { describe, expect, it } from "vitest";
import { applyBrowse, browseQuery, categoryCounts, matchesSearch, parseBrowse, relatedTo } from "./shop-browse";
import { photoDescription, type ShopProduct } from "./shop-shared";

/* Synthetic products only. */
const prod = (id: string, title: string, category: string | null, price: number | null, available: number): ShopProduct => ({
  id,
  handle: id,
  title,
  category,
  thumbnail: null,
  images: [],
  optionNames: [],
  photoRoles: [],
  labels: { testOnly: true, titleProvisional: true, priceSynthetic: true, gsId: id },
  variants: [{ id: `${id}-v`, title: "", sku: null, options: [], price, currency: "PKR", managed: true, backorder: false, available }],
});
const list = [
  prod("a", "Butterfly stud earrings", "Earrings", 3000, 4),
  prod("b", "Open leaf ring", "Rings", 1000, 0),
  prod("c", "Pearl strand necklace", "Necklaces", 5000, 2),
  prod("d", "Bird ring", "Rings", 2000, 1),
  prod("e", "Unpriced earrings", "Earrings", null, 5),
];

describe("browse state in the URL", () => {
  it("round-trips and ignores bad values", () => {
    const s = parseBrowse(new URLSearchParams("category=rings&q=leaf&sort=price-asc&stock=in"));
    expect(s).toEqual({ category: "rings", q: "leaf", sort: "price-asc", inStock: true });
    expect(browseQuery(s)).toBe("?category=rings&q=leaf&sort=price-asc&stock=in");
    expect(parseBrowse(new URLSearchParams("sort=evil&category=<script>"))).toEqual({ category: null, q: "", sort: "featured", inStock: false });
    expect(browseQuery(parseBrowse(new URLSearchParams("")))).toBe("");
    expect(parseBrowse({ q: "x".repeat(200) }).q).toHaveLength(80);
  });
});

describe("search, filter and sort", () => {
  it("searches title and category, all words, simple plurals", () => {
    expect(matchesSearch(list[0]!, "butterfly")).toBe(true);
    expect(matchesSearch(list[0]!, "BUTTERFLY earrings")).toBe(true);
    expect(matchesSearch(list[1]!, "rings")).toBe(true);
    expect(matchesSearch(list[1]!, "leaf pearl")).toBe(false);
    expect(matchesSearch(list[2]!, "")).toBe(true);
  });
  it("filters by category and stock, sorts by price and name", () => {
    expect(applyBrowse(list, { category: "rings", q: "", sort: "featured", inStock: false }).map((p) => p.id)).toEqual(["b", "d"]);
    expect(applyBrowse(list, { category: "rings", q: "", sort: "featured", inStock: true }).map((p) => p.id)).toEqual(["d"]);
    expect(applyBrowse(list, { category: null, q: "", sort: "price-asc", inStock: false }).map((p) => p.id)).toEqual(["b", "d", "a", "c", "e"]);
    expect(applyBrowse(list, { category: null, q: "", sort: "price-desc", inStock: false }).map((p) => p.id)).toEqual(["c", "a", "d", "b", "e"]);
    expect(applyBrowse(list, { category: null, q: "", sort: "name", inStock: false })[0]!.id).toBe("d");
    expect(applyBrowse(list, { category: null, q: "zzz", sort: "featured", inStock: false })).toEqual([]);
  });
  it("offers only categories present in the data, with counts", () => {
    expect(categoryCounts(list)).toEqual([
      { key: "earrings", label: "Earrings", count: 2 },
      { key: "necklaces", label: "Necklaces", count: 1 },
      { key: "rings", label: "Rings", count: 2 },
    ]);
  });
  it("related products: same category first, never the product itself", () => {
    expect(relatedTo(list, list[1]!, 3).map((p) => p.id)).toEqual(["d", "a", "c"]);
  });
});

describe("photo description from recorded roles", () => {
  it("never guesses", () => {
    expect(photoDescription(["product-shot", "model-shot"])).toBe("Shown on its own and worn.");
    expect(photoDescription(["model-shot"])).toBe("Shown worn.");
    expect(photoDescription(["product-shot"])).toBe("Shown on its own.");
    expect(photoDescription([])).toBe("");
  });
});
