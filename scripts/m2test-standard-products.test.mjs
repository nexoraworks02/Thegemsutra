/**
 * THEGEMSUTRA M2.3 - standard demo products: structure, availability, images, inventory
 * enforcement and cart behaviour. ISOLATED TEST ENVIRONMENT ONLY.
 *
 * Run through the launcher (it verifies the environment and the catalog first):
 *   npm run m2test -- standard apply --reset-stock     (available stock back to the spec)
 *   npm run m2test -- standard-test
 *
 * Requests go only to http://127.0.0.1:9001; database reads/assertions only to
 * jemsutra_m2test on :5433 (identity + sentinel re-checked). Synthetic identities only.
 * Inventory behaviour is tested through Medusa's real cart workflows, not assumed.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { before, describe, test } from "node:test";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const requireBackend = createRequire(path.join(ROOT, "apps", "backend", "package.json"));
const requireImage = createRequire(path.join(ROOT, "services", "image", "package.json"));
const { Client } = requireBackend("pg");
const sharp = requireImage("sharp");

const BASE = "http://127.0.0.1:9001";
const KEY = process.env.M2TEST_PUBLISHABLE_KEY ?? "";
const DB_URL = process.env.M2TEST_DATABASE_URL ?? "";
const EXPECT = JSON.parse(readFileSync(process.env.M2TEST_STANDARD_EXPECT ?? "", "utf8"));
const SENTINEL = "thegemsutra:m2-commerce-test:isolated";
const RUN = Date.now().toString(36);
let seq = 0;

async function sql(text, params = []) {
  const u = new URL(DB_URL);
  if (u.port !== "5433" || u.pathname !== "/jemsutra_m2test") throw new Error("REFUSED: not the test database URL");
  const c = new Client({ connectionString: DB_URL });
  await c.connect();
  try {
    const { rows } = await c.query(`SELECT current_database() AS db, current_setting('port') AS port,
      shobj_description((SELECT oid FROM pg_database WHERE datname = current_database()), 'pg_database') AS label`);
    if (rows[0].db !== "jemsutra_m2test" || rows[0].port !== "5433" || rows[0].label !== SENTINEL) throw new Error("REFUSED: not the labelled test database");
    return (await c.query(text, params)).rows;
  } finally {
    await c.end();
  }
}
async function call(method, p, body) {
  const r = await fetch(BASE + p, { method, headers: { "content-type": "application/json", "x-publishable-api-key": KEY }, body: body === undefined ? undefined : JSON.stringify(body) });
  let json = null;
  try {
    json = await r.json();
  } catch {
    /* no body */
  }
  return { status: r.status, json };
}
const post = (p, b) => call("POST", p, b ?? {});
const get = (p) => call("GET", p);

let regionId;
let shippingOptionId;
const products = {}; // catalog_id -> store product
const variant = {}; // sku -> store variant

async function newCart() {
  const r = await post("/store/carts", { region_id: regionId });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  return r.json.cart.id;
}
const lines = (cartId) => sql("SELECT id, variant_id, quantity, unit_price::numeric AS unit_price, metadata FROM cart_line_item WHERE cart_id = $1 AND deleted_at IS NULL ORDER BY created_at", [cartId]);
const add = (cartId, sku, quantity, extra = {}) => post(`/store/carts/${cartId}/line-items`, { variant_id: variant[sku].id, quantity, ...extra });
async function available(sku) {
  const p = Object.values(products).find((x) => x.variants.some((v) => v.sku === sku));
  const r = await get(`/store/products?handle=${p.handle}&region_id=${regionId}&fields=*variants,+variants.inventory_quantity`);
  return r.json.products[0].variants.find((v) => v.sku === sku).inventory_quantity;
}
async function readyForCheckout(cartId) {
  const n = ++seq;
  const address = { first_name: "M2", last_name: `Standard${n}`, address_1: "1 Test Street", city: "Lahore", province: "Punjab", postal_code: "54000", country_code: "pk", phone: "+920000000000" };
  let r = await post(`/store/carts/${cartId}`, { email: `m2test+std-${RUN}-${n}@example.test`, shipping_address: address, billing_address: address });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  r = await post(`/store/carts/${cartId}/shipping-methods`, { option_id: shippingOptionId });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  r = await post("/store/payment-collections", { cart_id: cartId });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  r = await post(`/store/payment-collections/${r.json.payment_collection.id}/payment-sessions`, { provider_id: "pp_system_default" });
  assert.equal(r.status, 200, JSON.stringify(r.json));
}
const specOf = (cid) => EXPECT.products.find((p) => p.catalog_id === cid);
const stockOf = (sku) => EXPECT.products.flatMap((p) => p.variants).find((v) => v.sku === sku).stock;

before(async () => {
  assert.ok(KEY && DB_URL, "launcher must provide the test key and database URL");
  const regions = await get("/store/regions");
  assert.equal(regions.status, 200);
  regionId = regions.json.regions[0].id;
  for (const p of EXPECT.products) {
    const r = await get(`/store/products?handle=${p.handle}&region_id=${regionId}&fields=*variants,*variants.calculated_price,+variants.inventory_quantity,*variants.options,*images,*categories,*type,+metadata,+thumbnail`);
    assert.equal(r.status, 200, JSON.stringify(r.json));
    assert.equal(r.json.products.length, 1, `${p.catalog_id} must be listed once (run: npm run m2test -- standard apply)`);
    products[p.catalog_id] = r.json.products[0];
    for (const v of r.json.products[0].variants) variant[v.sku] = v;
  }
  for (const v of EXPECT.products.flatMap((p) => p.variants)) {
    assert.equal(variant[v.sku].inventory_quantity, v.stock, `${v.sku} available stock must equal the spec at the start (run: npm run m2test -- standard apply --reset-stock)`);
  }
  const probe = await newCart();
  const so = await get(`/store/shipping-options?cart_id=${probe}`);
  shippingOptionId = so.json.shipping_options.sort((a, b) => a.amount - b.amount)[0].id;
});

describe("catalog structure (native Medusa products)", () => {
  test("exactly the five approved demo products, mapped to the catalog", async () => {
    const rows = await sql("SELECT metadata->>'catalog_id' AS cid FROM product WHERE deleted_at IS NULL AND metadata->>'demo' = 'true' ORDER BY 1");
    assert.deepEqual(rows.map((r) => r.cid), EXPECT.products.map((p) => p.catalog_id).sort());
    for (const s of EXPECT.products) {
      const p = products[s.catalog_id];
      assert.equal(p.title, s.title, "title from the Demo Catalog");
      assert.deepEqual({ kind: p.metadata.kind, demo: p.metadata.demo, catalog_id: p.metadata.catalog_id }, { kind: "standard", demo: true, catalog_id: s.catalog_id });
      assert.equal(p.type?.value, EXPECT.productType);
      assert.deepEqual(p.categories.map((c) => c.name), [s.category]);
      assert.equal(p.metadata.personalised, undefined, "never flagged personalised");
    }
  });

  test("variants: SKUs, neutral options and synthetic prices", async () => {
    for (const s of EXPECT.products) {
      const p = products[s.catalog_id];
      assert.deepEqual(p.variants.map((v) => v.sku).sort(), s.variants.map((v) => v.sku).sort());
      for (const v of s.variants) {
        const sv = variant[v.sku];
        assert.ok(v.sku.startsWith("DEMO-"));
        assert.equal(sv.calculated_price.calculated_amount, v.price, `${v.sku} price`);
        assert.equal(sv.calculated_price.currency_code, "pkr");
        assert.deepEqual(sv.options.map((o) => o.value), [v.value]);
        assert.equal(sv.manage_inventory, true);
        assert.equal(sv.allow_backorder, false);
      }
    }
  });

  test("no design definitions and no claims fields were created", async () => {
    const d = await sql("SELECT style_code FROM design WHERE deleted_at IS NULL ORDER BY style_code");
    assert.deepEqual(d.map((r) => r.style_code), ["JS0001", "JS0002", "JS0003"]);
    const claims = await sql("SELECT count(*)::int AS n FROM product WHERE deleted_at IS NULL AND metadata->>'demo' = 'true' AND (weight IS NOT NULL OR length IS NOT NULL OR height IS NOT NULL OR width IS NOT NULL OR material IS NOT NULL OR origin_country IS NOT NULL)");
    assert.equal(claims[0].n, 0);
  });
});

describe("product images", () => {
  test("Medusa image + thumbnail point at the mapped catalog asset, served and aspect-correct", async () => {
    for (const s of EXPECT.products) {
      const p = products[s.catalog_id];
      assert.deepEqual(p.images.map((i) => i.url), [s.images.full]);
      assert.equal(p.thumbnail, s.images.card);
      assert.ok(p.images[0].url.includes(s.images.asset) && p.metadata.asset === s.images.asset, "photo mapping preserved");
      const full = await fetch(s.images.full);
      assert.equal(full.status, 200);
      assert.equal(full.headers.get("content-type"), "image/webp");
      const fm = await sharp(Buffer.from(await full.arrayBuffer())).metadata();
      const srcRatio = s.images.width / s.images.height;
      assert.ok(Math.abs(fm.width / fm.height - srcRatio) < 0.01, `${s.catalog_id} full image keeps the original aspect ratio (${fm.width}x${fm.height} vs source ${s.images.width}x${s.images.height})`);
      const card = await fetch(s.images.card);
      const cm = await sharp(Buffer.from(await card.arrayBuffer())).metadata();
      assert.equal(cm.width / cm.height, 0.8, "listing card is the 4:5 padded variant (no stretching)");
    }
  });

  test("images are reachable for the local storefront origin (127.0.0.1:3001)", async () => {
    for (const s of EXPECT.products) {
      const r = await fetch(s.images.full, { headers: { Origin: "http://127.0.0.1:3001" } });
      assert.equal(r.status, 200);
      assert.ok(["*", "http://127.0.0.1:3001"].includes(r.headers.get("access-control-allow-origin") ?? ""), "image service allows the storefront origin");
    }
  });
});

describe("availability and inventory enforcement (real cart workflows)", () => {
  test("store API reports availability per variant", async () => {
    for (const v of EXPECT.products.flatMap((p) => p.variants)) assert.equal(variant[v.sku].inventory_quantity, v.stock, v.sku);
  });

  test("two-option product: each option gets its own price; option B is limited to its stock", async () => {
    const cart = await newCart();
    assert.equal((await add(cart, "DEMO-RNG-001-A", 1)).status, 200);
    assert.equal((await add(cart, "DEMO-RNG-001-B", 2)).status, 200);
    let ls = await lines(cart);
    assert.equal(Number(ls.find((l) => l.variant_id === variant["DEMO-RNG-001-A"].id).unit_price), 11111);
    assert.equal(Number(ls.find((l) => l.variant_id === variant["DEMO-RNG-001-B"].id).unit_price), 22222);
    const over = await add(cart, "DEMO-RNG-001-B", 1); // would make 3 > stock 2
    assert.ok(over.status >= 400, `adding beyond stock must fail (got ${over.status})`);
    ls = await lines(cart);
    assert.equal(ls.find((l) => l.variant_id === variant["DEMO-RNG-001-B"].id).quantity, 2, "line unchanged after refusal");
  });

  test("single-option product with stock above the requested quantity", async () => {
    const cart = await newCart();
    assert.equal((await add(cart, "DEMO-NCK-004-1", 5)).status, 200);
    const [l] = await lines(cart);
    assert.equal(l.quantity, 5);
    assert.equal(Number(l.unit_price), 8888);
  });

  test("out-of-stock product cannot be added", async () => {
    const cart = await newCart();
    const r = await add(cart, "DEMO-RNG-008-1", 1);
    assert.ok(r.status >= 400, `out-of-stock add must fail (got ${r.status})`);
    assert.equal((await lines(cart)).length, 0);
    assert.equal(await available("DEMO-RNG-008-1"), 0);
  });

  test("quantity limit: up to stock is allowed, beyond is refused (add and update)", async () => {
    const cart = await newCart();
    const tooMany = await add(cart, "DEMO-EAR-002-1", stockOf("DEMO-EAR-002-1") + 1);
    assert.ok(tooMany.status >= 400, "adding more than stock fails");
    assert.equal((await add(cart, "DEMO-EAR-002-1", stockOf("DEMO-EAR-002-1"))).status, 200);
    const [l] = await lines(cart);
    const up = await post(`/store/carts/${cart}/line-items/${l.id}`, { quantity: stockOf("DEMO-EAR-002-1") + 1 });
    assert.ok(up.status >= 400, `update beyond stock must fail (got ${up.status})`);
    assert.equal((await lines(cart))[0].quantity, stockOf("DEMO-EAR-002-1"));
    assert.equal((await post(`/store/carts/${cart}/line-items/${l.id}`, { quantity: 4 })).status, 200);
    assert.equal((await lines(cart))[0].quantity, 4);
  });

  test("checkout reserves stock; the last unit sells out for the next shopper", async () => {
    const cart = await newCart();
    assert.equal((await add(cart, "DEMO-NCK-001-B", 1)).status, 200);
    assert.equal((await add(cart, "DEMO-NCK-001-A", 1)).status, 200);
    await readyForCheckout(cart);
    const c = await post(`/store/carts/${cart}/complete`);
    assert.equal(c.json?.type, "order", JSON.stringify(c.json));
    assert.equal(await available("DEMO-NCK-001-B"), 0, "single unit now reserved");
    assert.equal(await available("DEMO-NCK-001-A"), stockOf("DEMO-NCK-001-A") - 1);
    const res = await sql("SELECT count(*)::int AS n FROM reservation_item ri JOIN product_variant_inventory_item pvi ON pvi.inventory_item_id = ri.inventory_item_id WHERE ri.deleted_at IS NULL AND pvi.variant_id = $1", [variant["DEMO-NCK-001-B"].id]);
    assert.ok(res[0].n >= 1, "a reservation exists for the sold unit");
    const next = await newCart();
    const r = await add(next, "DEMO-NCK-001-B", 1);
    assert.ok(r.status >= 400, `sold-out variant must be refused (got ${r.status})`);
  });
});

describe("standard products with the M2.2 cart security in place", () => {
  test("mixed cart: personalised ring + standard product checks out with the right total", async () => {
    const cart = await newCart();
    assert.equal((await post("/store/designs/JS0001/cart-items", { cart_id: cart, config: { metal: "SS", stones: { s1: "S-RUBY" }, size: 8 } })).status, 200);
    assert.equal((await add(cart, "DEMO-NCK-004-1", 2)).status, 200);
    await readyForCheckout(cart);
    const c = await post(`/store/carts/${cart}/complete`);
    assert.equal(c.json?.type, "order", JSON.stringify(c.json));
    const items = c.json.order.items;
    assert.equal(items.reduce((s, i) => s + Number(i.unit_price) * Number(i.quantity), 0), 12900 + 2 * 8888);
    const std = items.find((i) => i.variant_id === variant["DEMO-NCK-004-1"].id);
    assert.ok(!std.metadata || Object.keys(std.metadata).length === 0, "standard order line carries no trusted metadata");
  });

  test("standard demo lines cannot carry personalised/trusted metadata", async () => {
    const cart = await newCart();
    const r = await add(cart, "DEMO-NCK-004-1", 1, { metadata: { style_code: "JS0001", design: { metal: "14KY" } } });
    assert.ok(r.status >= 400 && r.status < 500, `status ${r.status}`);
    assert.equal((await lines(cart)).length, 0);
  });

  test("browser-supplied price on a standard demo line is refused", async () => {
    const cart = await newCart();
    const r = await add(cart, "DEMO-NCK-004-1", 1, { unit_price: 1 });
    assert.equal(r.status, 400);
    assert.equal((await lines(cart)).length, 0);
  });
});
