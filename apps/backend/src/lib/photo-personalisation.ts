/**
 * Photo-based personalised products (kind B) on the server: definition loading, eligibility,
 * trusted line metadata and checkout verification. Built on the shared design-engine module
 * (`photo-personalisation.ts`), following the M2.2 model used for the ring designer:
 * - the browser sends raw values; the server validates, prices and writes the line (qty 1);
 * - checkout rebuilds every line from its stored values and the CURRENT definition.
 *
 * Definitions live in the product's admin-written metadata (`metadata.photo_personalisation`) and
 * are validated on every use. In this milestone ONLY synthetic test fixtures in the isolated test
 * database are served (no client product has confirmed options yet).
 *
 * This file must not import cart-security.ts (cart-security imports it to dispatch verification).
 */
import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
import {
  buildTrustedPersonalisation,
  isSellable,
  photoEngravingLines,
  validatePersonalisationDef,
  verifyTrustedPersonalisation,
  type PersonalisationValues,
  type PhotoPersonalisationDef,
  type TrustedPersonalisation,
} from "@jemsutra/design-engine";

export const PHOTO_KEY = "photo_personalisation";
export const PHOTO_HANDLE_RE = /^test-photo-[a-z0-9-]{3,40}$/;
const LINE_REF = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const isPlainObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const canon = (v: unknown): unknown => (Array.isArray(v) ? v.map(canon) : isPlainObject(v) ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, canon(v[k])])) : v);
const same = (a: unknown, b: unknown) => JSON.stringify(canon(JSON.parse(JSON.stringify(a ?? null)))) === JSON.stringify(canon(JSON.parse(JSON.stringify(b ?? null))));

/** The isolated M2 test database (the launcher enforces DB_NAME); never true for a real store. */
export const isM2TestDatabase = (env: NodeJS.ProcessEnv = process.env) => env.DB_NAME === "jemsutra_m2test";

/** Product metadata flags required before a product may use this route in this milestone. */
export function photoProductEligible(meta: Record<string, unknown> | null | undefined): boolean {
  return (
    !!meta &&
    meta.photo_personalised === true &&
    meta.personalised === true && // standard cart routes refuse it (M2.2 classification)
    meta.test_only === true &&
    meta.synthetic_fixture === true && // synthetic test definitions only - no client products yet
    isM2TestDatabase()
  );
}

export interface PhotoProduct {
  id: string;
  handle: string;
  title: string;
  thumbnail: string | null;
  images: string[];
  variantId: string;
  def: PhotoPersonalisationDef;
}

type RawProduct = { id: string; handle: string; title: string; thumbnail?: string | null; metadata?: Record<string, unknown> | null; images?: { url: string; rank?: number }[]; variants?: { id: string }[] };

function toPhotoProduct(p: RawProduct): PhotoProduct | null {
  const meta = p.metadata ?? {};
  if (!photoProductEligible(meta)) return null;
  const def = meta[PHOTO_KEY] as PhotoPersonalisationDef | undefined;
  if (!def || validatePersonalisationDef(def).length || !isSellable(def)) return null;
  if (!p.variants || p.variants.length !== 1) return null; // one made-to-order variant; options are personalisation fields
  return {
    id: p.id,
    handle: p.handle,
    title: p.title,
    thumbnail: p.thumbnail ?? null,
    images: [...(p.images ?? [])].sort((a, b) => (a.rank ?? 0) - (b.rank ?? 0)).map((i) => i.url),
    variantId: p.variants[0]!.id,
    def,
  };
}

const FIELDS = ["id", "handle", "title", "thumbnail", "metadata", "images.url", "images.rank", "variants.id"];

export async function loadPhotoProductByHandle(container: MedusaContainer, handle: string): Promise<PhotoProduct | null> {
  if (!PHOTO_HANDLE_RE.test(handle)) return null;
  const query = container.resolve(ContainerRegistrationKeys.QUERY);
  const { data } = await query.graph({ entity: "product", fields: FIELDS, filters: { handle } });
  const p = (data as RawProduct[])[0];
  return p ? toPhotoProduct(p) : null;
}

export async function loadPhotoProductById(container: MedusaContainer, productId: string): Promise<PhotoProduct | null> {
  const query = container.resolve(ContainerRegistrationKeys.QUERY);
  const { data } = await query.graph({ entity: "product", fields: FIELDS, filters: { id: productId } });
  const p = (data as RawProduct[])[0];
  return p ? toPhotoProduct(p) : null;
}

/** Path back to the product page (for "Modify item"); the line id is added by the storefront. */
export const photoProductPath = (handle: string) => `/test/personalise/${handle}`;

/** Exact metadata the server stores on a photo-personalised line (line_ref excluded). */
export function buildPhotoLineMetadata(product: PhotoProduct, raw: unknown):
  | { ok: true; unitPrice: number; metadata: Record<string, unknown>; trusted: TrustedPersonalisation }
  | { ok: false; errors: Record<string, string> } {
  const built = buildTrustedPersonalisation(product.def, raw);
  if (!built.ok) return built;
  const t = built.line;
  return {
    ok: true,
    unitPrice: t.unit_price,
    trusted: t,
    metadata: {
      [PHOTO_KEY]: t,
      design_summary: t.summary,
      engraving_lines: photoEngravingLines(product.def, t.values as PersonalisationValues),
      image_url: product.thumbnail ?? product.images[0] ?? null,
      product_path: photoProductPath(product.handle),
    },
  };
}

/**
 * Checkout / add-to-cart verification of a line on a photo-personalised product: rebuild from the
 * stored raw values and the CURRENT definition; every field must match. Empty array = valid.
 */
export async function verifyPhotoPersonalisedLine(
  container: MedusaContainer,
  productId: string | null,
  line: { variant_id?: string | null; quantity: number | string; unit_price: number | string; metadata?: unknown },
): Promise<string[]> {
  if (!productId) return ["unknown product"];
  const product = await loadPhotoProductById(container, productId);
  if (!product) return ["this personalised product is not available"];
  if (line.variant_id !== product.variantId) return ["line is not on the product's variant"];
  const meta = isPlainObject(line.metadata) ? line.metadata : null;
  if (!meta || !isPlainObject(meta[PHOTO_KEY])) return ["missing personalisation data"];
  const stored = meta[PHOTO_KEY] as unknown as TrustedPersonalisation;
  const problems: string[] = [];
  const v = verifyTrustedPersonalisation(product.def, stored, { unit_price: Number(line.unit_price), quantity: Number(line.quantity) });
  if (!v.ok) problems.push(v.reason);
  const rebuilt = buildPhotoLineMetadata(product, stored.values ?? {});
  if (!rebuilt.ok) return [...problems, "stored values are no longer valid"];
  const { line_ref, ...rest } = meta;
  if (line_ref !== undefined && (typeof line_ref !== "string" || !LINE_REF.test(line_ref))) problems.push("invalid line reference");
  if (!same(rest, rebuilt.metadata)) problems.push("personalisation details do not match the server's record");
  return problems;
}
