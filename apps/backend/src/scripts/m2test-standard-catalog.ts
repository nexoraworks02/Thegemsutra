/**
 * M2 TEST ENVIRONMENT ONLY - import / clean up the approved standard demo products.
 * Run through the launcher (never directly):
 *   npm run m2test -- standard plan            dry run: report proposed changes, write nothing
 *   npm run m2test -- standard apply           create/update exactly the approved products
 *   npm run m2test -- standard apply --reset-stock   also reset available stock to the spec
 *   npm run m2test -- standard cleanup-plan    dry run: what cleanup would remove (+ references)
 *   npm run m2test -- standard cleanup         remove the demo products if nothing references them
 *
 * Inputs (prepared and validated by the launcher): the reviewed spec
 * scripts/m2test-standard-products.json merged with the authoritative Demo Catalog entries
 * (title, slug, image asset). Products are native Medusa products: no design definitions.
 *
 * Fail-closed: refuses outside the labelled jemsutra_m2test database, without the launcher's
 * explicit write flag, on any collision with personalised products, and on inconsistent SKUs,
 * categories or image mappings. Never deletes variants during import; cleanup only touches
 * products that are demo + standard + an approved catalog id + the expected handle.
 */
import { readFileSync } from "node:fs";
import type { ExecArgs, MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys, Modules, ProductStatus } from "@medusajs/framework/utils";
import {
  createInventoryLevelsWorkflow,
  createProductTypesWorkflow,
  createProductVariantsWorkflow,
  createProductsWorkflow,
  deleteProductsWorkflow,
  updateInventoryLevelsWorkflow,
  updateProductVariantsWorkflow,
  updateProductsWorkflow,
} from "@medusajs/medusa/core-flows";
import { listDesigns } from "../lib/designs";
import { assertM2TestDatabase } from "../lib/m2test-guard";

type Mode = "plan" | "apply" | "cleanup-plan" | "cleanup";
interface SpecVariant { sku: string; value: string; price: number; stock: number }
interface InputProduct {
  catalog_id: string;
  title: string;
  handle: string;
  category: string; // Medusa category name
  option: string;
  scenario: string;
  images: { full: string; card: string; asset: string; width: number; height: number };
  variants: SpecVariant[];
}
interface Input { productType: string; resetStock: boolean; products: InputProduct[] }

const DESCRIPTION = "Temporary demo product for local testing only. Not for sale. Material, stones, size and price are not confirmed.";
const isRepdigit = (n: number) => Number.isInteger(n) && n >= 11 && /^(\d)\1+$/.test(String(n));

interface Existing {
  id: string;
  handle: string;
  title: string;
  description: string | null;
  thumbnail: string | null;
  status: string;
  type_id: string | null;
  metadata: Record<string, unknown> | null;
  images: { url: string }[];
  categories: { id: string; name: string }[];
  variants: { id: string; sku: string | null; title: string; manage_inventory: boolean; allow_backorder: boolean; prices?: { amount: number; currency_code: string }[]; inventory_items?: { inventory_item_id: string }[] }[];
}

export default async function standardCatalog({ container }: ExecArgs) {
  await assertM2TestDatabase();
  if (process.env.M2TEST_WRITES !== "allowed-by-launcher") throw new Error("REFUSED: run through `npm run m2test -- standard ...` (launcher checks missing).");
  const mode = process.env.M2TEST_STANDARD_MODE as Mode;
  if (!["plan", "apply", "cleanup-plan", "cleanup"].includes(mode)) throw new Error(`Unknown mode ${mode}`);
  const input = JSON.parse(readFileSync(process.env.M2TEST_STANDARD_INPUT ?? "", "utf8")) as Input;

  const query = container.resolve(ContainerRegistrationKeys.QUERY);
  const pg = container.resolve(ContainerRegistrationKeys.PG_CONNECTION) as unknown as { raw: (sql: string, b?: unknown[]) => Promise<{ rows: Record<string, unknown>[] }> };
  const approvedIds = input.products.map((p) => p.catalog_id);
  const handles = input.products.map((p) => p.handle);
  const skus = input.products.flatMap((p) => p.variants.map((v) => v.sku));

  // ---------------------------------------------------------------- spec validation
  const errors: string[] = [];
  if (input.products.length !== 5) errors.push(`expected exactly 5 approved products, got ${input.products.length}`);
  if (new Set(skus).size !== skus.length) errors.push("duplicate SKUs in the spec");
  for (const p of input.products) {
    if (!/^DEMO-(RNG|EAR|NCK|SET)-\d{3}$/.test(p.catalog_id)) errors.push(`${p.catalog_id}: not a demo catalog id`);
    const values = p.variants.map((v) => v.value);
    if (new Set(values).size !== values.length) errors.push(`${p.catalog_id}: duplicate option values`);
    for (const v of p.variants) {
      if (!v.sku.startsWith(`${p.catalog_id}-`)) errors.push(`${v.sku}: SKU must start with ${p.catalog_id}-`);
      if (!isRepdigit(v.price)) errors.push(`${v.sku}: price must be a synthetic repeated-digit value`);
      if (!Number.isInteger(v.stock) || v.stock < 0) errors.push(`${v.sku}: stock must be a whole number >= 0`);
    }
  }

  // ---------------------------------------------------------------- personalised-product collisions
  const designs = await listDesigns(container);
  const styles = designs.map((d) => d.style_code);
  const designProductIds = new Set(designs.map((d) => d.product_id).filter(Boolean));
  for (const s of skus) if (styles.some((st) => s === st || s.startsWith(`${st}-`))) errors.push(`${s}: collides with personalised style code`);
  for (const h of handles) if (designs.some((d) => (d.definition as { slug?: string }).slug === h)) errors.push(`${h}: handle collides with a personalised design`);

  // ---------------------------------------------------------------- current state
  const fields = ["id", "handle", "title", "description", "thumbnail", "status", "type_id", "metadata", "images.url", "categories.id", "categories.name", "variants.id", "variants.sku", "variants.title", "variants.manage_inventory", "variants.allow_backorder", "variants.prices.amount", "variants.prices.currency_code", "variants.inventory_items.inventory_item_id"];
  const { data: byHandle } = await query.graph({ entity: "product", fields, filters: { handle: handles } });
  const { data: bySku } = await query.graph({ entity: "product_variant", fields: ["id", "sku", "product_id"], filters: { sku: skus } });
  const { data: allProducts } = await query.graph({ entity: "product", fields: ["id", "handle", "metadata"] });
  const existing = new Map<string, Existing>();
  for (const p of byHandle as unknown as Existing[]) {
    const meta = p.metadata ?? {};
    const spec = input.products.find((x) => x.handle === p.handle)!;
    if (designProductIds.has(p.id) || meta.personalised === true) errors.push(`${p.handle}: existing product is personalised - refusing to touch it`);
    else if (meta.kind !== "standard" || meta.demo !== true || meta.catalog_id !== spec.catalog_id) errors.push(`${p.handle}: an unrelated product already uses this handle (metadata does not match ${spec.catalog_id})`);
    else existing.set(spec.catalog_id, p);
  }
  for (const v of bySku as { id: string; sku: string; product_id: string }[]) {
    const owner = [...existing.values()].find((p) => p.id === v.product_id);
    if (!owner) errors.push(`${v.sku}: SKU already used by another product (${v.product_id})`);
  }
  // A demo product with an approved id but an unexpected handle = inconsistent mapping.
  for (const p of allProducts as { id: string; handle: string; metadata?: Record<string, unknown> | null }[]) {
    const cid = p.metadata?.catalog_id;
    if (typeof cid === "string" && approvedIds.includes(cid) && !handles.includes(p.handle)) errors.push(`${cid}: found on product ${p.handle}, expected ${input.products.find((x) => x.catalog_id === cid)!.handle}`);
  }

  // Categories and product type
  const { data: categories } = await query.graph({ entity: "product_category", fields: ["id", "name"] });
  const categoryId = (name: string) => {
    const hits = (categories as { id: string; name: string }[]).filter((c) => c.name === name);
    if (hits.length !== 1) errors.push(`category "${name}" must exist exactly once (found ${hits.length})`);
    return hits[0]?.id ?? "";
  };
  const catIds = new Map(input.products.map((p) => [p.catalog_id, categoryId(p.category)]));
  const { data: types } = await query.graph({ entity: "product_type", fields: ["id", "value"], filters: { value: input.productType } });
  let typeId = (types[0] as { id: string } | undefined)?.id ?? null;

  if (errors.length) {
    console.log(`REFUSED (${errors.length} problem(s)):`);
    for (const e of errors) console.log(`  - ${e}`);
    throw new Error("standard catalog: refused");
  }

  if (mode === "cleanup-plan" || mode === "cleanup") return cleanup(container, pg, mode, input, existing);

  // ---------------------------------------------------------------- plan
  const location = await container.resolve(Modules.STOCK_LOCATION).listStockLocations({ name: "Lahore Workshop" });
  if (location.length !== 1) throw new Error("stock location 'Lahore Workshop' must exist exactly once");
  const locationId = location[0]!.id;
  const levels = await stockLevels(pg, [...existing.values()].flatMap((p) => p.variants.flatMap((v) => (v.inventory_items ?? []).map((i) => i.inventory_item_id))), locationId);

  type Action = { catalog_id: string; action: "create" | "update" | "unchanged"; changes: string[] };
  const plan: Action[] = [];
  for (const spec of input.products) {
    const cur = existing.get(spec.catalog_id);
    if (!cur) {
      plan.push({ catalog_id: spec.catalog_id, action: "create", changes: [`product "${spec.title}" (${spec.handle})`, ...spec.variants.map((v) => `variant ${v.sku} ${spec.option}=${v.value} PKR ${v.price}, stock ${v.stock}`)] });
      continue;
    }
    const changes: string[] = [];
    const meta = cur.metadata ?? {};
    if (cur.title !== spec.title) changes.push(`title "${cur.title}" -> "${spec.title}"`);
    if (cur.description !== DESCRIPTION) changes.push("description");
    if (cur.thumbnail !== spec.images.card) changes.push(`thumbnail image mapping changed -> ${spec.images.asset}`);
    if (cur.images.map((i) => i.url).join("|") !== spec.images.full) changes.push(`product image mapping changed -> ${spec.images.asset}`);
    if (meta.asset !== spec.images.asset) changes.push(`image asset ${String(meta.asset)} -> ${spec.images.asset}`);
    if (cur.status !== ProductStatus.PUBLISHED) changes.push(`status ${cur.status} -> published`);
    if (cur.type_id !== typeId) changes.push("product type");
    if (cur.categories.map((c) => c.id).join() !== catIds.get(spec.catalog_id)) changes.push(`category -> ${spec.category}`);
    for (const v of spec.variants) {
      const cv = cur.variants.find((x) => x.sku === v.sku);
      if (!cv) {
        changes.push(`add variant ${v.sku}`);
        continue;
      }
      const price = cv.prices?.find((p) => p.currency_code === "pkr")?.amount;
      if (Number(price) !== v.price) changes.push(`${v.sku} price ${price} -> ${v.price}`);
      if (!cv.manage_inventory || cv.allow_backorder) changes.push(`${v.sku} inventory settings`);
      const lvl = levels.get(cv.inventory_items?.[0]?.inventory_item_id ?? "");
      const available = lvl ? lvl.stocked - lvl.reserved : null;
      if (available !== v.stock) {
        if (input.resetStock) changes.push(`${v.sku} available stock ${available ?? "none"} -> ${v.stock} (--reset-stock)`);
        else console.log(`  note: ${v.sku} available stock is ${available ?? "none"} (spec ${v.stock}); unchanged without --reset-stock`);
      }
    }
    for (const cv of cur.variants) if (!spec.variants.some((v) => v.sku === cv.sku)) console.log(`  note: ${cur.handle} has extra variant ${cv.sku} - never deleted by the importer`);
    plan.push({ catalog_id: spec.catalog_id, action: changes.length ? "update" : "unchanged", changes });
  }
  if (!typeId) console.log(`  product type "${input.productType}" will be created`);
  console.log(`\n${mode === "plan" ? "PLAN (dry run - nothing written)" : "APPLY"}:`);
  for (const a of plan) console.log(`  ${a.action.toUpperCase().padEnd(9)} ${a.catalog_id}${a.changes.length ? `\n${a.changes.map((c) => `              - ${c}`).join("\n")}` : ""}`);
  console.log(`  summary: ${plan.filter((a) => a.action === "create").length} create, ${plan.filter((a) => a.action === "update").length} update, ${plan.filter((a) => a.action === "unchanged").length} unchanged`);
  if (mode === "plan") return;

  // ---------------------------------------------------------------- apply
  if (!typeId) {
    const { result } = await createProductTypesWorkflow(container).run({ input: { product_types: [{ value: input.productType }] } });
    typeId = result[0]!.id;
  }
  const salesChannels = await container.resolve(Modules.SALES_CHANNEL).listSalesChannels({ name: "Default Sales Channel" });
  const [profile] = await container.resolve(Modules.FULFILLMENT).listShippingProfiles({ type: "default" });
  const metadataFor = (s: InputProduct) => ({ kind: "standard", demo: true, catalog_id: s.catalog_id, asset: s.images.asset, test_scenario: s.scenario });
  let writes = 0;

  for (const a of plan) {
    const spec = input.products.find((p) => p.catalog_id === a.catalog_id)!;
    if (a.action === "create") {
      const { result } = await createProductsWorkflow(container).run({
        input: {
          products: [
            {
              title: spec.title,
              handle: spec.handle,
              description: DESCRIPTION,
              status: ProductStatus.PUBLISHED,
              type_id: typeId!,
              category_ids: [catIds.get(spec.catalog_id)!],
              thumbnail: spec.images.card,
              images: [{ url: spec.images.full }],
              metadata: metadataFor(spec),
              shipping_profile_id: profile?.id,
              sales_channels: salesChannels[0] ? [{ id: salesChannels[0].id }] : [],
              options: [{ title: spec.option, values: spec.variants.map((v) => v.value) }],
              variants: spec.variants.map((v) => ({
                title: `${spec.option} ${v.value}`,
                sku: v.sku,
                manage_inventory: true,
                allow_backorder: false,
                options: { [spec.option]: v.value },
                prices: [{ amount: v.price, currency_code: "pkr" }],
              })),
            },
          ],
        },
      });
      writes++;
      await setStock(container, query, pg, result[0]!.id, spec, locationId, true);
      continue;
    }
    if (a.action === "update") {
      const cur = existing.get(spec.catalog_id)!;
      await updateProductsWorkflow(container).run({
        input: {
          selector: { id: cur.id },
          update: { title: spec.title, description: DESCRIPTION, status: ProductStatus.PUBLISHED, type_id: typeId!, category_ids: [catIds.get(spec.catalog_id)!], thumbnail: spec.images.card, images: [{ url: spec.images.full }], metadata: metadataFor(spec) },
        },
      });
      for (const v of spec.variants) {
        const cv = cur.variants.find((x) => x.sku === v.sku);
        if (!cv) {
          await createProductVariantsWorkflow(container).run({
            input: { product_variants: [{ product_id: cur.id, title: `${spec.option} ${v.value}`, sku: v.sku, manage_inventory: true, allow_backorder: false, options: { [spec.option]: v.value }, prices: [{ amount: v.price, currency_code: "pkr" }] }] },
          });
        } else {
          await updateProductVariantsWorkflow(container).run({
            input: { selector: { id: cv.id }, update: { manage_inventory: true, allow_backorder: false, prices: [{ amount: v.price, currency_code: "pkr" }] } },
          });
        }
      }
      writes++;
      await setStock(container, query, pg, cur.id, spec, locationId, input.resetStock);
    }
  }
  console.log(`\nDone: ${writes} product(s) written.`);
}

// ---------------------------------------------------------------- inventory helpers

async function stockLevels(pg: { raw: (s: string, b?: unknown[]) => Promise<{ rows: Record<string, unknown>[] }> }, itemIds: string[], locationId: string) {
  const map = new Map<string, { id: string; stocked: number; reserved: number }>();
  if (!itemIds.length) return map;
  const { rows } = await pg.raw(`SELECT id, inventory_item_id, stocked_quantity::numeric AS stocked, reserved_quantity::numeric AS reserved FROM inventory_level WHERE deleted_at IS NULL AND location_id = ? AND inventory_item_id = ANY(?)`, [locationId, itemIds]);
  for (const r of rows) map.set(String(r.inventory_item_id), { id: String(r.id), stocked: Number(r.stocked), reserved: Number(r.reserved) });
  return map;
}

/** Create missing stock levels; with `reset`, set stocked = spec + currently reserved (so AVAILABLE = spec). */
async function setStock(container: MedusaContainer, query: { graph: (...a: never[]) => Promise<{ data: unknown[] }> }, pg: Parameters<typeof stockLevels>[0], productId: string, spec: InputProduct, locationId: string, reset: boolean) {
  const { data } = await (query.graph as unknown as (o: object) => Promise<{ data: { sku: string; inventory_items?: { inventory_item_id: string }[] }[] }>)({ entity: "product_variant", fields: ["sku", "inventory_items.inventory_item_id"], filters: { product_id: productId } });
  const itemFor = (sku: string) => data.find((v) => v.sku === sku)?.inventory_items?.[0]?.inventory_item_id;
  const ids = spec.variants.map((v) => itemFor(v.sku)).filter((x): x is string => !!x);
  if (ids.length !== spec.variants.length) throw new Error(`${spec.catalog_id}: every variant must have an inventory item`);
  const levels = await stockLevels(pg, ids, locationId);
  const create = spec.variants.filter((v) => !levels.has(itemFor(v.sku)!)).map((v) => ({ inventory_item_id: itemFor(v.sku)!, location_id: locationId, stocked_quantity: v.stock }));
  if (create.length) await createInventoryLevelsWorkflow(container).run({ input: { inventory_levels: create } });
  if (!reset) return;
  const updates = spec.variants
    .map((v) => ({ v, lvl: levels.get(itemFor(v.sku)!) }))
    .filter(({ v, lvl }) => lvl && lvl.stocked - lvl.reserved !== v.stock)
    .map(({ v, lvl }) => ({ id: lvl!.id, inventory_item_id: itemFor(v.sku)!, location_id: locationId, stocked_quantity: v.stock + lvl!.reserved }));
  if (updates.length) await updateInventoryLevelsWorkflow(container).run({ input: { updates } });
}

// ---------------------------------------------------------------- cleanup

async function cleanup(container: MedusaContainer, pg: Parameters<typeof stockLevels>[0], mode: Mode, input: Input, existing: Map<string, Existing>) {
  const products = [...existing.values()];
  const blocked = ["JS0001", "JS0002", "JS0003", "JSN900"];
  for (const p of products) {
    const meta = p.metadata ?? {};
    const spec = input.products.find((x) => x.catalog_id === meta.catalog_id);
    if (!spec || meta.demo !== true || meta.kind !== "standard" || p.handle !== spec.handle || p.variants.some((v) => blocked.some((b) => (v.sku ?? "").startsWith(b)))) {
      throw new Error(`REFUSED: ${p.handle} is not an approved standard demo product`);
    }
  }
  const variantIds = products.flatMap((p) => p.variants.map((v) => v.id));
  const itemIds = products.flatMap((p) => p.variants.flatMap((v) => (v.inventory_items ?? []).map((i) => i.inventory_item_id)));
  const count = async (sql: string, ids: string[]) => (ids.length ? Number((await pg.raw(sql, [ids])).rows[0]!.n) : 0);
  const refs = {
    activeCartLines: await count(`SELECT count(*) AS n FROM cart_line_item li JOIN cart c ON c.id = li.cart_id WHERE li.deleted_at IS NULL AND c.completed_at IS NULL AND li.variant_id = ANY(?)`, variantIds),
    completedCartLines: await count(`SELECT count(*) AS n FROM cart_line_item li JOIN cart c ON c.id = li.cart_id WHERE li.deleted_at IS NULL AND c.completed_at IS NOT NULL AND li.variant_id = ANY(?)`, variantIds),
    orderLines: await count(`SELECT count(*) AS n FROM order_line_item WHERE deleted_at IS NULL AND variant_id = ANY(?)`, variantIds),
    reservations: await count(`SELECT count(*) AS n FROM reservation_item WHERE deleted_at IS NULL AND inventory_item_id = ANY(?)`, itemIds),
  };
  const levelCount = await count(`SELECT count(*) AS n FROM inventory_level WHERE deleted_at IS NULL AND inventory_item_id = ANY(?)`, itemIds);

  console.log(`\nCLEANUP ${mode === "cleanup-plan" ? "PLAN (dry run - nothing written)" : ""}`);
  for (const p of products) console.log(`  product ${p.handle} (${(p.metadata ?? {}).catalog_id}) - ${p.variants.length} variant(s): ${p.variants.map((v) => v.sku).join(", ")}`);
  console.log(`  totals: ${products.length} products, ${variantIds.length} variants, ${itemIds.length} inventory items, ${levelCount} stock levels`);
  console.log(`  references: active cart lines ${refs.activeCartLines}, completed cart lines ${refs.completedCartLines}, order lines ${refs.orderLines}, reservations ${refs.reservations}`);
  console.log("  never targeted: JS0001-JS0003, JSN900, fixtures, any product that is not demo+standard+approved id+expected handle");
  const referenced = refs.activeCartLines + refs.completedCartLines + refs.orderLines + refs.reservations > 0;
  if (referenced) console.log("  SAFE STOP: carts or orders reference these products; cleanup would refuse (orders keep their history).");
  if (mode === "cleanup-plan" || !products.length) return;
  if (referenced) throw new Error("REFUSED: demo products are referenced by carts/orders - not deleting");
  await deleteProductsWorkflow(container).run({ input: { ids: products.map((p) => p.id) } });
  const left = await count(`SELECT count(*) AS n FROM inventory_item WHERE deleted_at IS NULL AND id = ANY(?)`, itemIds);
  console.log(`  deleted ${products.length} products and ${variantIds.length} variants; inventory items remaining: ${left}`);
}
