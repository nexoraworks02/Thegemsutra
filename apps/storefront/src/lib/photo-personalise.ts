import { connection } from "next/server";
import type { PhotoPersonalisationDef } from "@jemsutra/design-engine";
import { clientTestEnabled, isLoopbackBackend } from "./client-guard";
import { MEDUSA_URL, StoreError, store } from "./medusa";

/**
 * Synthetic photo-personalisation fixtures (server only, per request; local testing only).
 * The backend serves a product here only when it is an eligible synthetic fixture with a valid,
 * confirmed definition - never a client product.
 */
export type PublicPhotoDef = Pick<PhotoPersonalisationDef, "productId" | "version" | "status" | "basePrice" | "fields">;
export interface PhotoProductView {
  product: { id: string; handle: string; title: string; thumbnail: string | null; images: string[] };
  definition: PublicPhotoDef;
}

const enabled = () => clientTestEnabled() && isLoopbackBackend(MEDUSA_URL);

export async function getPhotoProduct(handle: string): Promise<{ status: "disabled" } | { status: "missing" } | { status: "error" } | ({ status: "ok" } & PhotoProductView)> {
  await connection();
  if (!enabled()) return { status: "disabled" };
  try {
    const r = await store<PhotoProductView>(`/store/photo-personalisation/${encodeURIComponent(handle)}`);
    return { status: "ok", ...r };
  } catch (e) {
    if (e instanceof StoreError && e.status === 404) return { status: "missing" };
    return { status: "error" };
  }
}

export async function listPhotoProducts(): Promise<{ status: "disabled" } | { status: "error" } | { status: "ok"; products: { handle: string; title: string; thumbnail: string | null; basePrice: number | null }[] }> {
  await connection();
  if (!enabled()) return { status: "disabled" };
  try {
    const { products } = await store<{ products: { handle: string; title: string; thumbnail?: string | null; metadata?: Record<string, unknown> | null }[] }>(
      "/store/products?limit=100&fields=handle,title,thumbnail,%2Bmetadata",
    );
    const list = products
      .filter((p) => p.metadata?.photo_personalised === true && p.metadata?.synthetic_fixture === true && p.metadata?.test_only === true)
      .map((p) => ({ handle: p.handle, title: p.title, thumbnail: p.thumbnail ?? null, basePrice: ((p.metadata?.photo_personalisation as { basePrice?: number } | undefined)?.basePrice ?? null) as number | null }));
    return { status: "ok", products: list };
  } catch {
    return { status: "error" };
  }
}
