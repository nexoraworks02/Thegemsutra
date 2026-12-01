/**
 * M2 TEST ENVIRONMENT ONLY - import / clean up real client products (test listings), in batches.
 * Run through the launcher (never directly):
 *   npm run m2test -- client plan              dry run: proposed changes, nothing written
 *   npm run m2test -- client apply             create/update exactly the 8 products
 *   npm run m2test -- client apply --reset-stock   also reset available stock to the spec
 *   npm run m2test -- client cleanup-plan      dry run: what cleanup would remove (+ references)
 *   npm run m2test -- client cleanup           remove them if no cart/order/reservation refers to them
 *
 * Input (built and verified by the launcher): scripts/m2test-client-products.json merged with the
 * ACTIVE client catalog manifest (provisional titles, the exact two-photo galleries, derivative URLs
 * served by the local image service). Native Medusa standard products, one neutral test variant,
 * synthetic PKR prices. No design definitions, no material/stone/size/weight fields.
 *
 * Identity: metadata.gs_id (+ handle = lower-case GS id). Fail-closed: labelled jemsutra_m2test only,
 * launcher write flag required; refuses on any handle/SKU owned by another product, on DEMO or
 * personalised products, on style-code-like SKUs and on non-synthetic prices. Never deletes variants
 * during import; cleanup only touches client test products of the spec and refuses while referenced.
 */
import { readFileSync } from "node:fs";
import type { ExecArgs, MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys, Modules, ProductStatus } from "@medusajs/framework/utils";
import {
  createInventoryLevelsWorkflow,
  createProductTypesWorkflow,
  createProductsWorkflow,
  deleteProductsWorkflow,
  updateInventoryLevelsWorkflow,
  updateProductVariantsWorkflow,
  updateProductsWorkflow,
} from "@medusajs/medusa/core-flows";
import { listDesigns } from "../lib/designs";
import { assertM2TestDatabase } from "../lib/m2test-guard";

type Mode = "plan" | "apply" | "cleanup-plan" | "cleanup";
interface GalleryImage { photo: string; role: string; url: string; width: number; height: number }
interface InputProduct {
  gs_id: string;
  title: string;
  title_status: string;
  handle: string;
  category: string; // Medusa category name
  sku: string;
  price: number;
  stock: number;
  scenario: string;
  manifest_version: string;
  gallery: GalleryImage[];
  thumbnail: string;
}
interface Input { productType: string; option: { title: string; value: string }; resetStock: boolean; expectedCount: number; products: InputProduct[] }
/** Upper bound per run (configurable batches; keeps a mistaken spec from touching the whole catalog at once). */
const MAX_BATCH = Number(process.env.M2TEST_CLIENT_MAX_BATCH ?? 40);
const ROLES = new Set(["product-shot", "model-shot", "studio-render"]);
type Pg = { raw: (sql: string, b?: unknown[]) => Promise<{ rows: Record<string, unknown>[] }> };

export const CLIENT_TEST_DESCRIPTION =
  "Provisional test listing for local testing only. Not for sale. The name is a working title; metal, stones, size, price and availability are not confirmed.";
const isRepdigit = (n: number) => Number.isInteger(n) && n >= 11 && /^(\d)\1+$/.test(String(n));
const GS_RE = /^GS-(EAR|NCK|BRC|RNG|ACC|SET|OTH)-\d{3}$/;
const PROTECTED = ["JS0001", "JS0002", "JS0003", "JSN900"];

interface Existing {
  id: string;
  handle: string;
  title: string;
  description: string | null;
  thumbnail: string | null;
  status: string;
  type_id: string | null;
  metadata: Record<string, unknown> | null;
  images: { url: string; rank?: number }[];
  categories: { id: string }[];
  variants: { id: string; sku: string | null; manage_inventory: boolean; allow_backorder: boolean; prices?: { amount: number; currency_code: string }[]; inventory_items?: { inventory_item_id: string }[] }[];
}
const metadataFor = (s: InputProduct) => ({
  kind: "standard",
  client_catalog: true,
  test_only: true,
  gs_id: s.gs_id,
  manifest_version: s.manifest_version,
  gallery_photos: s.gallery.map((g) => g.photo),
  gallery_roles: s.gallery.map((g) => g.role),
  title_status: s.title_status,
  specifications_status: "unconfirmed",
  publication_status: "not-approved",
  price_status: "synthetic-test",
  test_scenario: s.scenario,
});
/** Order-insensitive for object keys (jsonb reorders them), order-sensitive for arrays. */
const canon = (v: unknown): unknown => (Array.isArray(v) ? v.map(canon) : v && typeof v === "object" ? Object.fromEntries(Object.keys(v as object).sort().map((k) => [k, canon((v as Record<string, unknown>)[k])])) : v);
const orderedUrls = (imgs: { url: string; rank?: number }[]) => [...imgs].sort((a, b) => (a.rank ?? 0) - (b.rank ?? 0)).map((i) => i.url);

export default async function clientCatalog({ container }: ExecArgs) {
  await assertM2TestDatabase();
  if (process.env.M2TEST_WRITES !== "allowed-by-launcher") throw new Error("REFUSED: run through `npm run m2test -- client ...` (launcher checks missing).");
  const mode = process.env.M2TEST_CLIENT_MODE as Mode;
  if (!["plan", "apply", "cleanup-plan", "cleanup"].includes(mode)) throw new Error(`Unknown mode ${mode}`);
  const input = JSON.parse(readFileSync(process.env.M2TEST_CLIENT_INPUT ?? "", "utf8")) as Input;

  const query = container.resolve(ContainerRegistrationKeys.QUERY);
  const pg = container.resolve(ContainerRegistrationKeys.PG_CONNECTION) as unknown as Pg;
  const ids = input.products.map((p) => p.gs_id);
  const handles = input.products.map((p) => p.handle);
  const skus = input.products.map((p) => p.sku);

  // ---------------------------------------------------------------- input validation
  const errors: string[] = [];
  if (input.products.length < 1 || input.products.length !== input.expectedCount) errors.push(`expected ${input.expectedCount} products from the launcher, got ${input.products.length}`);
  if (input.products.length > MAX_BATCH) errors.push(`batch of ${input.products.length} exceeds the limit of ${MAX_BATCH} products per run (use --batch, or set M2TEST_CLIENT_MAX_BATCH)`);
  if (new Set(ids).size !== ids.length || new Set(skus).size !== skus.length || new Set(handles).size !== handles.length) errors.push("duplicate GS ids, SKUs or handles in the input");
  for (const p of input.products) {
    if (!GS_RE.test(p.gs_id)) errors.push(`${p.gs_id}: not a GS id`);
    if (p.handle !== p.gs_id.toLowerCase()) errors.push(`${p.gs_id}: handle must be ${p.gs_id.toLowerCase()}`);
    if (p.sku !== `${p.gs_id}-T1`) errors.push(`${p.gs_id}: SKU must be ${p.gs_id}-T1`);
    if (!isRepdigit(p.price)) errors.push(`${p.sku}: price must be a synthetic repeated-digit value`);
    if (!Number.isInteger(p.stock) || p.stock < 0) errors.push(`${p.sku}: stock must be a whole number >= 0`);
    if (p.gallery.length < 1 || p.gallery.some((g) => !ROLES.has(g.role))) errors.push(`${p.gs_id}: gallery needs at least one photo with a known role`);
    if (new Set(p.gallery.map((g) => g.photo)).size !== p.gallery.length) errors.push(`${p.gs_id}: duplicate photo in gallery`);
    if (!p.title?.trim()) errors.push(`${p.gs_id}: missing provisional title`);
    for (const g of p.gallery) if (!/^http:\/\/(127\.0\.0\.1|localhost):\d+\/client-catalog\/img\/ph_[0-9a-f]{16}\/w\d+-[0-9a-f]{10}\.webp$/.test(g.url)) errors.push(`${p.gs_id}: unexpected image URL ${g.url}`);
  }
  for (const s of skus) if (PROTECTED.some((st) => s.startsWith(st)) || s.startsWith("DEMO-")) errors.push(`${s}: reserved SKU prefix`);

  const designs = await listDesigns(container);
  const designProductIds = new Set(designs.map((d) => d.product_id).filter(Boolean));
  for (const s of skus) if (designs.some((d) => s === d.style_code || s.startsWith(`${d.style_code}-`))) errors.push(`${s}: collides with a personalised style code`);
  for (const h of handles) if (designs.some((d) => (d.definition as { slug?: string }).slug === h)) errors.push(`${h}: handle collides with a personalised design`);

  // ---------------------------------------------------------------- current state
  const fields = ["id", "handle", "title", "description", "thumbnail", "status", "type_id", "metadata", "images.url", "images.rank", "categories.id", "variants.id", "variants.sku", "variants.manage_inventory", "variants.allow_backorder", "variants.prices.amount", "variants.prices.currency_code", "variants.inventory_items.inventory_item_id"];
  const { data: byHandle } = await query.graph({ entity: "product", fields, filters: { handle: handles } });
  const { data: bySku } = await query.graph({ entity: "product_variant", fields: ["id", "sku", "product_id"], filters: { sku: skus } });
  const { data: allProducts } = await query.graph({ entity: "product", fields: ["id", "handle", "metadata"] });
  const existing = new Map<string, Existing>();
  for (const p of byHandle as unknown as Existing[]) {
    const meta = p.metadata ?? {};
    const spec = input.products.find((x) => x.handle === p.handle)!;
    if (designProductIds.has(p.id) || meta.personalised === true) errors.push(`${p.handle}: existing product is personalised - refusing to touch it`);
    else if (meta.demo === true) errors.push(`${p.handle}: existing product is a DEMO product - refusing to touch it`);
    else if (meta.client_catalog !== true || meta.test_only !== true || meta.gs_id !== spec.gs_id) errors.push(`${p.handle}: an unrelated product already uses this handle`);
    else existing.set(spec.gs_id, p);
  }
  for (const v of bySku as { sku: string; product_id: string }[]) if (![...existing.values()].some((p) => p.id === v.product_id)) errors.push(`${v.sku}: SKU already used by another product (${v.product_id})`);
  // Duplicate prevention: a GS id may live on exactly one product, the one with the expected handle.
  for (const p of allProducts as { handle: string; metadata?: Record<string, unknown> | null }[]) {
    const gid = p.metadata?.gs_id;
    if (typeof gid === "string" && ids.includes(gid) && p.handle !== gid.toLowerCase()) errors.push(`${gid}: also found on product ${p.handle} (duplicate identity)`);
  }
  const { data: categories } = await query.graph({ entity: "product_category", fields: ["id", "name"] });
  const catId = new Map<string, string>();
  for (const name of new Set(input.products.map((p) => p.category))) {
    const hits = (categories as { id: string; name: string }[]).filter((c) => c.name === name);
    if (hits.length !== 1) errors.push(`category "${name}" must exist exactly once (found ${hits.length})`);
    else catId.set(name, hits[0]!.id);
  }
  const { data: types } = await query.graph({ entity: "product_type", fields: ["id", "value"], filters: { value: input.productType } });
  let typeId = (types[0] as { id: string } | undefined)?.id ?? null;

  if (errors.length) {
    console.log(`REFUSED (${errors.length} problem(s)):`);
    for (const e of errors) console.log(`  - ${e}`);
    throw new Error("client catalog: refused");
  }
  if (mode === "cleanup-plan" || mode === "cleanup") return cleanup(container, pg, mode, input, existing);

  // ---------------------------------------------------------------- plan
  const location = await container.resolve(Modules.STOCK_LOCATION).listStockLocations({ name: "Lahore Workshop" });
  if (location.length !== 1) throw new Error("stock location 'Lahore Workshop' must exist exactly once");
  const locationId = location[0]!.id;
  const levels = await stockLevels(pg, [...existing.values()].flatMap((p) => p.variants.flatMap((v) => (v.inventory_items ?? []).map((i) => i.inventory_item_id))), locationId);

  type Action = { gs_id: string; action: "create" | "update" | "unchanged"; changes: string[] };
  const plan: Action[] = [];
  for (const s of input.products) {
    const cur = existing.get(s.gs_id);
    if (!cur) {
      plan.push({ gs_id: s.gs_id, action: "create", changes: [`product "${s.title}" (${s.handle}) [${s.title_status}]`, `variant ${s.sku} ${input.option.title}=${input.option.value} PKR ${s.price}, stock ${s.stock}`, `gallery ${s.gallery.map((g) => `${g.photo} (${g.role})`).join(", ")}`] });
      continue;
    }
    const changes: string[] = [];
    if (cur.title !== s.title) changes.push(`title "${cur.title}" -> "${s.title}"`);
    if (cur.description !== CLIENT_TEST_DESCRIPTION) changes.push("description");
    if (cur.thumbnail !== s.thumbnail) changes.push("thumbnail");
    if (orderedUrls(cur.images).join("|") !== s.gallery.map((g) => g.url).join("|")) changes.push(`gallery -> ${s.gallery.map((g) => g.photo).join(", ")}`);
    if (JSON.stringify(canon(cur.metadata ?? {})) !== JSON.stringify(canon(metadataFor(s)))) changes.push("metadata (labels / manifest version)");
    if (cur.status !== ProductStatus.PUBLISHED) changes.push(`status ${cur.status} -> published`);
    if (cur.type_id !== typeId) changes.push("product type");
    if (cur.categories.map((c) => c.id).join() !== catId.get(s.category)) changes.push(`category -> ${s.category}`);
    const cv = cur.variants.find((v) => v.sku === s.sku);
    if (!cv) errors.push(`${s.gs_id}: variant ${s.sku} is missing on the existing product - clean up and re-import`);
    else {
      const price = cv.prices?.find((p) => p.currency_code === "pkr")?.amount;
      if (Number(price) !== s.price) changes.push(`${s.sku} price ${price} -> ${s.price}`);
      if (!cv.manage_inventory || cv.allow_backorder) changes.push(`${s.sku} inventory settings`);
      const lvl = levels.get(cv.inventory_items?.[0]?.inventory_item_id ?? "");
      const available = lvl ? lvl.stocked - lvl.reserved : null;
      if (available !== s.stock) {
        if (input.resetStock) changes.push(`${s.sku} available stock ${available ?? "none"} -> ${s.stock} (--reset-stock)`);
        else console.log(`  note: ${s.sku} available stock is ${available ?? "none"} (spec ${s.stock}); unchanged without --reset-stock`);
      }
    }
    for (const v of cur.variants) if (v.sku !== s.sku) console.log(`  note: ${cur.handle} has extra variant ${v.sku} - never deleted by the importer`);
    plan.push({ gs_id: s.gs_id, action: changes.length ? "update" : "unchanged", changes });
  }
  if (errors.length) {
    for (const e of errors) console.log(`  - ${e}`);
    throw new Error("client catalog: refused");
  }
  if (!typeId) console.log(`  product type "${input.productType}" will be created`);
  console.log(`\n${mode === "plan" ? "PLAN (dry run - nothing written)" : "APPLY"}:`);
  for (const a of plan) console.log(`  ${a.action.toUpperCase().padEnd(9)} ${a.gs_id}${a.changes.length ? `\n${a.changes.map((c) => `              - ${c}`).join("\n")}` : ""}`);
  console.log(`  summary: ${plan.filter((a) => a.action === "create").length} create, ${plan.filter((a) => a.action === "update").length} update, ${plan.filter((a) => a.action === "unchanged").length} unchanged`);
  if (mode === "plan") return;

  // ---------------------------------------------------------------- apply
  if (!typeId) {
    const { result } = await createProductTypesWorkflow(container).run({ input: { product_types: [{ value: input.productType }] } });
    typeId = result[0]!.id;
  }
  const salesChannels = await container.resolve(Modules.SALES_CHANNEL).listSalesChannels({ name: "Default Sales Channel" });
  const [profile] = await container.resolve(Modules.FULFILLMENT).listShippingProfiles({ type: "default" });
  let writes = 0;
  for (const a of plan) {
    const s = input.products.find((p) => p.gs_id === a.gs_id)!;
    const productFields = {
      title: s.title,
      description: CLIENT_TEST_DESCRIPTION,
      status: ProductStatus.PUBLISHED,
      type_id: typeId!,
      category_ids: [catId.get(s.category)!],
      thumbnail: s.thumbnail,
      images: s.gallery.map((g) => ({ url: g.url })), // order = verified gallery order
      metadata: metadataFor(s),
    };
    if (a.action === "create") {
      const { result } = await createProductsWorkflow(container).run({
        input: {
          products: [
            {
              ...productFields,
              handle: s.handle,
              shipping_profile_id: profile?.id,
              sales_channels: salesChannels[0] ? [{ id: salesChannels[0].id }] : [],
              options: [{ title: input.option.title, values: [input.option.value] }],
              variants: [{ title: `${input.option.title} ${input.option.value}`, sku: s.sku, manage_inventory: true, allow_backorder: false, options: { [input.option.title]: input.option.value }, prices: [{ amount: s.price, currency_code: "pkr" }] }],
            },
          ],
        },
      });
      writes++;
      await setStock(container, query, pg, result[0]!.id, s, locationId, true);
    } else if (a.action === "update") {
      const cur = existing.get(s.gs_id)!;
      await updateProductsWorkflow(container).run({ input: { selector: { id: cur.id }, update: productFields } });
      const cv = cur.variants.find((v) => v.sku === s.sku)!;
      await updateProductVariantsWorkflow(container).run({ input: { selector: { id: cv.id }, update: { manage_inventory: true, allow_backorder: false, prices: [{ amount: s.price, currency_code: "pkr" }] } } });
      writes++;
      await setStock(container, query, pg, cur.id, s, locationId, input.resetStock);
    }
  }
  console.log(`\nDone: ${writes} product(s) written.`);
}

async function stockLevels(pg: Pg, itemIds: string[], locationId: string) {
  const map = new Map<string, { id: string; stocked: number; reserved: number }>();
  if (!itemIds.length) return map;
  const { rows } = await pg.raw(`SELECT id, inventory_item_id, stocked_quantity::numeric AS stocked, reserved_quantity::numeric AS reserved FROM inventory_level WHERE deleted_at IS NULL AND location_id = ? AND inventory_item_id = ANY(?)`, [locationId, itemIds]);
  for (const r of rows) map.set(String(r.inventory_item_id), { id: String(r.id), stocked: Number(r.stocked), reserved: Number(r.reserved) });
  return map;
}

/** Create a missing stock level; with `reset`, set stocked = spec + reserved (AVAILABLE = spec). */
async function setStock(container: MedusaContainer, query: unknown, pg: Pg, productId: string, s: InputProduct, locationId: string, reset: boolean) {
  const { data } = await (query as { graph: (o: object) => Promise<{ data: { sku: string; inventory_items?: { inventory_item_id: string }[] }[] }> }).graph({ entity: "product_variant", fields: ["sku", "inventory_items.inventory_item_id"], filters: { product_id: productId } });
  const item = data.find((v) => v.sku === s.sku)?.inventory_items?.[0]?.inventory_item_id;
  if (!item) throw new Error(`${s.gs_id}: the variant must have an inventory item`);
  const lvl = (await stockLevels(pg, [item], locationId)).get(item);
  if (!lvl) await createInventoryLevelsWorkflow(container).run({ input: { inventory_levels: [{ inventory_item_id: item, location_id: locationId, stocked_quantity: s.stock }] } });
  else if (reset && lvl.stocked - lvl.reserved !== s.stock) await updateInventoryLevelsWorkflow(container).run({ input: { updates: [{ id: lvl.id, inventory_item_id: item, location_id: locationId, stocked_quantity: s.stock + lvl.reserved }] } });
}

async function cleanup(container: MedusaContainer, pg: Pg, mode: Mode, input: Input, existing: Map<string, Existing>) {
  const products = [...existing.values()];
  for (const p of products) {
    const meta = p.metadata ?? {};
    const s = input.products.find((x) => x.gs_id === meta.gs_id);
    if (!s || meta.client_catalog !== true || meta.test_only !== true || meta.demo === true || p.handle !== s.handle || p.variants.some((v) => PROTECTED.some((b) => (v.sku ?? "").startsWith(b)))) throw new Error(`REFUSED: ${p.handle} is not one of the client test products`);
  }
  const variantIds = products.flatMap((p) => p.variants.map((v) => v.id));
  const itemIds = products.flatMap((p) => p.variants.flatMap((v) => (v.inventory_items ?? []).map((i) => i.inventory_item_id)));
  const count = async (sql: string, list: string[]) => (list.length ? Number((await pg.raw(sql, [list])).rows[0]!.n) : 0);
  const refs = {
    activeCartLines: await count(`SELECT count(*) AS n FROM cart_line_item li JOIN cart c ON c.id = li.cart_id WHERE li.deleted_at IS NULL AND c.completed_at IS NULL AND li.variant_id = ANY(?)`, variantIds),
    completedCartLines: await count(`SELECT count(*) AS n FROM cart_line_item li JOIN cart c ON c.id = li.cart_id WHERE li.deleted_at IS NULL AND c.completed_at IS NOT NULL AND li.variant_id = ANY(?)`, variantIds),
    orderLines: await count(`SELECT count(*) AS n FROM order_line_item WHERE deleted_at IS NULL AND variant_id = ANY(?)`, variantIds),
    reservations: await count(`SELECT count(*) AS n FROM reservation_item WHERE deleted_at IS NULL AND inventory_item_id = ANY(?)`, itemIds),
  };
  console.log(`\nCLEANUP ${mode === "cleanup-plan" ? "PLAN (dry run - nothing written)" : ""}`);
  for (const p of products) console.log(`  product ${p.handle} (${String((p.metadata ?? {}).gs_id)}) - ${p.variants.map((v) => v.sku).join(", ")}`);
  console.log(`  totals: ${products.length} products, ${variantIds.length} variants, ${itemIds.length} inventory items`);
  console.log(`  references: active cart lines ${refs.activeCartLines}, completed cart lines ${refs.completedCartLines}, order lines ${refs.orderLines}, reservations ${refs.reservations}`);
  console.log("  never targeted: DEMO products, JS0001-JS0003, JSN900, fixtures, anything without client_catalog + test_only + a spec GS id");
  const referenced = Object.values(refs).some((n) => n > 0);
  if (referenced) console.log("  SAFE STOP: carts or orders reference these products; cleanup would refuse.");
  if (mode === "cleanup-plan" || !products.length) return;
  if (referenced) throw new Error("REFUSED: client test products are referenced by carts/orders - not deleting");
  await deleteProductsWorkflow(container).run({ input: { ids: products.map((p) => p.id) } });
  console.log(`  deleted ${products.length} products and ${variantIds.length} variants`);
}
