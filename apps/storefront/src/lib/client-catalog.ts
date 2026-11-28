import { connection } from "next/server";
import { clientTestEnabled, isLoopbackBackend } from "./client-guard";
import { MEDUSA_URL, store } from "./medusa";
import { STORE_PRODUCT_FIELDS, isClientTestProduct, toShopProduct, type ShopProduct, type StoreProductRaw } from "./shop-shared";

/**
 * Client test catalog data (server only, per request). Returns:
 * - { status: "disabled" } when this build/environment must not show it (production without the
 *   local flag, or a backend that is not on this machine);
 * - { status: "error" } when the backend can't be reached;
 * - { status: "ok", products } with ONLY products labelled client_catalog + test_only.
 * Call inside <Suspense>.
 */
export type ClientCatalogResult = { status: "disabled" } | { status: "error"; message: string } | { status: "ok"; products: ShopProduct[]; regionId: string };

async function pkRegion(): Promise<string> {
  const { regions } = await store<{ regions: { id: string; countries?: { iso_2: string }[] }[] }>("/store/regions");
  const r = regions.find((x) => x.countries?.some((c) => c.iso_2 === "pk")) ?? regions[0];
  if (!r) throw new Error("no region");
  return r.id;
}

export async function getClientCatalog(): Promise<ClientCatalogResult> {
  await connection();
  if (!clientTestEnabled() || !isLoopbackBackend(MEDUSA_URL)) return { status: "disabled" };
  try {
    const regionId = await pkRegion();
    const { products } = await store<{ products: StoreProductRaw[] }>(`/store/products?limit=100&region_id=${regionId}&fields=${encodeURIComponent(STORE_PRODUCT_FIELDS)}`);
    const list = products.filter(isClientTestProduct).map(toShopProduct).sort((a, b) => (a.labels.gsId ?? a.handle).localeCompare(b.labels.gsId ?? b.handle));
    return { status: "ok", products: list, regionId };
  } catch {
    return { status: "error", message: "The test store backend could not be reached." };
  }
}

export async function getClientProduct(handle: string): Promise<{ status: "disabled" } | { status: "error"; message: string } | { status: "missing" } | { status: "ok"; product: ShopProduct; regionId: string }> {
  await connection();
  if (!clientTestEnabled() || !isLoopbackBackend(MEDUSA_URL)) return { status: "disabled" };
  try {
    const regionId = await pkRegion();
    const { products } = await store<{ products: StoreProductRaw[] }>(`/store/products?handle=${encodeURIComponent(handle)}&region_id=${regionId}&fields=${encodeURIComponent(STORE_PRODUCT_FIELDS)}`);
    const raw = products.find((p) => p.handle === handle);
    if (!raw || !isClientTestProduct(raw)) return { status: "missing" };
    return { status: "ok", product: toShopProduct(raw), regionId };
  } catch {
    return { status: "error", message: "The test store backend could not be reached." };
  }
}
