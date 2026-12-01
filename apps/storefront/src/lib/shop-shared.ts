/**
 * Standard (non-personalised) product model for the storefront, mapped from the Medusa Store API.
 * Pure functions only (shared by server pages, client components and unit tests).
 *
 * Prices and stock always come from Medusa (calculated_price / inventory_quantity); the browser
 * never sends a price. Products may have several real variants later; today the client test
 * listings have one neutral test variant each.
 */

export interface ShopImage {
  url: string;
  alt: string;
}
export interface ShopVariant {
  id: string;
  title: string;
  sku: string | null;
  options: { option: string; value: string }[];
  price: number | null; // server-calculated, in currency units
  currency: string; // upper-case, e.g. "PKR"
  managed: boolean;
  backorder: boolean;
  available: number | null; // null = not tracked
}
export interface ShopProduct {
  id: string;
  handle: string;
  title: string;
  category: string | null;
  thumbnail: string | null;
  images: ShopImage[];
  variants: ShopVariant[];
  optionNames: string[];
  labels: { testOnly: boolean; titleProvisional: boolean; priceSynthetic: boolean; gsId: string | null };
  /** Role of each photo, in gallery order, from the importer (product-shot / model-shot / studio-render). */
  photoRoles: string[];
}

/** Raw Store API product (only the fields we read). */
export interface StoreProductRaw {
  id: string;
  handle: string;
  title: string;
  thumbnail?: string | null;
  metadata?: Record<string, unknown> | null;
  categories?: { name: string }[] | null;
  images?: { url: string; rank?: number | null }[] | null;
  options?: { id: string; title: string }[] | null;
  variants?: {
    id: string;
    title?: string | null;
    sku?: string | null;
    manage_inventory?: boolean | null;
    allow_backorder?: boolean | null;
    inventory_quantity?: number | null;
    options?: { value: string; option?: { title?: string } | null; option_id?: string }[] | null;
    calculated_price?: { calculated_amount?: number | null; currency_code?: string | null } | null;
  }[] | null;
}

export const STORE_PRODUCT_FIELDS = "*variants,*variants.calculated_price,+variants.inventory_quantity,*variants.options,*variants.options.option,*options,*images,*categories,+metadata,+thumbnail";

/** Client test listing = labelled by the guarded importer (never inferred from the title or images). */
export const isClientTestProduct = (p: StoreProductRaw) => p.metadata?.client_catalog === true && p.metadata?.test_only === true;

export function toShopProduct(p: StoreProductRaw): ShopProduct {
  const m = p.metadata ?? {};
  const images = [...(p.images ?? [])]
    .sort((a, b) => (a.rank ?? 0) - (b.rank ?? 0))
    .filter((im, i, all) => all.findIndex((x) => x.url === im.url) === i)
    .map((im, i, all) => ({ url: im.url, alt: `${p.title} - photo ${i + 1} of ${all.length}` }));
  const optionNames = (p.options ?? []).map((o) => o.title);
  const variants: ShopVariant[] = (p.variants ?? []).map((v) => ({
    id: v.id,
    title: v.title ?? "",
    sku: v.sku ?? null,
    options: (v.options ?? []).map((o) => ({ option: o.option?.title ?? (p.options ?? []).find((x) => x.id === o.option_id)?.title ?? "", value: o.value })),
    price: typeof v.calculated_price?.calculated_amount === "number" ? v.calculated_price.calculated_amount : null,
    currency: (v.calculated_price?.currency_code ?? "pkr").toUpperCase(),
    managed: v.manage_inventory !== false,
    backorder: v.allow_backorder === true,
    available: v.manage_inventory === false ? null : typeof v.inventory_quantity === "number" ? Math.max(0, v.inventory_quantity) : 0,
  }));
  return {
    id: p.id,
    handle: p.handle,
    title: p.title,
    category: p.categories?.[0]?.name ?? null,
    thumbnail: p.thumbnail ?? images[0]?.url ?? null,
    images,
    variants,
    optionNames,
    labels: {
      testOnly: m.test_only === true,
      titleProvisional: m.title_status !== "client-confirmed",
      priceSynthetic: m.price_status === "synthetic-test",
      gsId: typeof m.gs_id === "string" ? m.gs_id : null,
    },
    photoRoles: Array.isArray(m.gallery_roles) ? (m.gallery_roles as unknown[]).filter((r): r is string => typeof r === "string") : [],
  };
}

/** How many of this variant a shopper may put in the cart now (Infinity when stock isn't tracked). */
export function maxQuantity(v: ShopVariant): number {
  if (!v.managed || v.backorder || v.available === null) return Number.POSITIVE_INFINITY;
  return v.available;
}
export const isPurchasable = (v: ShopVariant) => v.price !== null && maxQuantity(v) > 0;

export type Availability = { state: "in" | "low" | "out"; label: string };
export function availability(v: ShopVariant | undefined): Availability {
  if (!v || v.price === null) return { state: "out", label: "Unavailable" };
  const max = maxQuantity(v);
  if (max <= 0) return { state: "out", label: "Out of stock" };
  if (max <= 3) return { state: "low", label: `Only ${max} left` };
  return { state: "in", label: "In stock" };
}
/** Product-level availability (best variant). */
export function productAvailability(p: ShopProduct): Availability {
  const best = [...p.variants].sort((a, b) => maxQuantity(b) - maxQuantity(a))[0];
  return availability(best);
}
/** Lowest server price among purchasable variants (or any variant), for listings. */
export function fromPrice(p: ShopProduct): { amount: number; currency: string; varies: boolean } | null {
  const priced = p.variants.filter((v) => v.price !== null);
  if (!priced.length) return null;
  const pool = priced.some(isPurchasable) ? priced.filter(isPurchasable) : priced;
  const min = Math.min(...pool.map((v) => v.price!));
  return { amount: min, currency: pool[0]!.currency, varies: new Set(priced.map((v) => v.price)).size > 1 };
}

/** Pick the variant matching selected option values; with one variant, that variant. */
export function findVariant(p: ShopProduct, selected: Record<string, string>): ShopVariant | undefined {
  if (p.variants.length === 1) return p.variants[0];
  return p.variants.find((v) => v.options.every((o) => selected[o.option] === o.value));
}
/** Is this option value selectable given the other selections (exists + purchasable)? */
export function optionValueState(p: ShopProduct, selected: Record<string, string>, option: string, value: string): "ok" | "out" | "none" {
  const cands = p.variants.filter((v) => v.options.some((o) => o.option === option && o.value === value) && v.options.every((o) => o.option === option || !selected[o.option] || selected[o.option] === o.value));
  if (!cands.length) return "none";
  return cands.some(isPurchasable) ? "ok" : "out";
}
export function optionValues(p: ShopProduct, option: string): string[] {
  return [...new Set(p.variants.flatMap((v) => v.options.filter((o) => o.option === option).map((o) => o.value)))];
}
/** Initial selection: first purchasable variant (or the first variant). */
export function initialSelection(p: ShopProduct): Record<string, string> {
  const v = p.variants.find(isPurchasable) ?? p.variants[0];
  return Object.fromEntries((v?.options ?? []).map((o) => [o.option, o.value]));
}

export const clampQuantity = (q: number, max: number) => Math.max(1, Math.min(Number.isFinite(q) ? Math.floor(q) : 1, Math.max(1, max)));

/**
 * Readable message for a failed add/update. Medusa refuses quantities above stock with a 400
 * ("Some variant does not have the required inventory" or similar); never show raw internals.
 */
export function cartErrorMessage(status: number, message: string, available?: number | null): string {
  if (status === 0) return message;
  if (/inventory|stock|quantity/i.test(message) || status === 409) {
    if (available === 0) return "Sorry, this piece has just sold out.";
    if (typeof available === "number") return `Only ${available} available. Please lower the quantity.`;
    return "There isn't enough stock for that quantity. Please lower it and try again.";
  }
  if (status >= 500) return "Something went wrong on our side. Please try again.";
  return "We couldn't update your bag. Please refresh the page and try again.";
}

/** Plain description of what the photos show, from their recorded roles (never guessed from pixels). */
export function photoDescription(roles: string[]): string {
  const has = (r: string) => roles.includes(r);
  if (has("product-shot") && has("model-shot")) return "Shown on its own and worn.";
  if (has("model-shot")) return "Shown worn.";
  if (has("product-shot")) return "Shown on its own.";
  if (has("studio-render")) return "Studio image.";
  return "";
}
