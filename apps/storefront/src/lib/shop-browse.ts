/**
 * Collection browsing over server data: category, search, sort and availability filter.
 * Pure (unit-tested); state lives in the URL so views can be shared and restored.
 */
import { fromPrice, isPurchasable, type ShopProduct } from "./shop-shared";

export const SORTS = {
  featured: "Featured",
  "price-asc": "Price: low to high",
  "price-desc": "Price: high to low",
  name: "Name: A to Z",
} as const;
export type SortKey = keyof typeof SORTS;

export interface BrowseState {
  category: string | null; // lower-case category name, e.g. "earrings"
  q: string;
  sort: SortKey;
  inStock: boolean;
}

export const categoryKey = (p: ShopProduct) => (p.category ?? "Jewelry").toLowerCase();

export function parseBrowse(params: URLSearchParams | Record<string, string | undefined>): BrowseState {
  const get = (k: string) => (params instanceof URLSearchParams ? params.get(k) : params[k]) ?? "";
  const sort = get("sort");
  const category = get("category").toLowerCase().trim();
  return {
    category: /^[a-z][a-z -]{0,30}$/.test(category) ? category : null,
    q: get("q").slice(0, 80),
    sort: (sort in SORTS ? sort : "featured") as SortKey,
    inStock: get("stock") === "in",
  };
}

export function browseQuery(s: BrowseState): string {
  const p = new URLSearchParams();
  if (s.category) p.set("category", s.category);
  if (s.q.trim()) p.set("q", s.q.trim());
  if (s.sort !== "featured") p.set("sort", s.sort);
  if (s.inStock) p.set("stock", "in");
  const q = p.toString();
  return q ? `?${q}` : "";
}

const norm = (t: string) => t.toLowerCase().normalize("NFKD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9 ]+/g, " ").trim();

/** All search words must appear in the title or the category (simple, predictable matching). */
export function matchesSearch(p: ShopProduct, q: string): boolean {
  const words = norm(q).split(/\s+/).filter(Boolean);
  if (!words.length) return true;
  const hay = norm(`${p.title} ${p.category ?? ""}`);
  return words.every((w) => hay.includes(w) || (w.endsWith("s") && hay.includes(w.slice(0, -1))));
}

export function applyBrowse(products: ShopProduct[], s: BrowseState): ShopProduct[] {
  const list = products.filter((p) => (!s.category || categoryKey(p) === s.category) && matchesSearch(p, s.q) && (!s.inStock || p.variants.some(isPurchasable)));
  const price = (p: ShopProduct) => fromPrice(p)?.amount ?? Number.POSITIVE_INFINITY;
  const sorted = [...list];
  if (s.sort === "price-asc") sorted.sort((a, b) => price(a) - price(b) || a.title.localeCompare(b.title));
  else if (s.sort === "price-desc") sorted.sort((a, b) => (price(b) === Infinity ? -1 : price(a) === Infinity ? 1 : price(b) - price(a)) || a.title.localeCompare(b.title));
  else if (s.sort === "name") sorted.sort((a, b) => a.title.localeCompare(b.title));
  return sorted;
}

/** Categories present in the data, with counts (only real categories are offered). */
export function categoryCounts(products: ShopProduct[]): { key: string; label: string; count: number }[] {
  const m = new Map<string, { label: string; count: number }>();
  for (const p of products) {
    const k = categoryKey(p);
    const e = m.get(k) ?? { label: p.category ?? "Jewelry", count: 0 };
    e.count++;
    m.set(k, e);
  }
  return [...m.entries()].map(([key, v]) => ({ key, ...v })).sort((a, b) => a.label.localeCompare(b.label));
}

/** Up to `n` other products, same category first. */
export function relatedTo(products: ShopProduct[], product: ShopProduct, n = 4): ShopProduct[] {
  const others = products.filter((p) => p.id !== product.id);
  const same = others.filter((p) => categoryKey(p) === categoryKey(product));
  return [...same, ...others.filter((p) => categoryKey(p) !== categoryKey(product))].slice(0, n);
}
