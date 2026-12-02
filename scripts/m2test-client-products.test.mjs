/**
 * THEGEMSUTRA - first 8 real client products (test listings): structure, labels, galleries,
 * prices, availability, carts and security. ISOLATED TEST ENVIRONMENT ONLY.
 *
 * Run through the launcher (it verifies the environment, the vault manifest and the images first):
 *   npm run m2test -- client apply --reset-stock   (available stock back to the spec)
 *   npm run m2test -- client-test
 *
 * Requests go only to http://127.0.0.1:9001 and the local image service; database reads only to
 * jemsutra_m2test on :5433 (identity + sentinel re-checked). Synthetic identities only.
 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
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
const EXPECT = JSON.parse(readFileSync(process.env.M2TEST_CLIENT_EXPECT ?? "", "utf8"));
const SENTINEL = "thegemsutra:m2-commerce-test:isolated";
const OUTBOX = path.join(ROOT, "apps", "backend", ".outbox-m2test");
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
const products = {}; // gs_id -> store product
const variant = {}; // sku -> store variant
const spec = (gs) => EXPECT.products.find((p) => p.gs_id === gs);
const sku = (gs) => spec(gs).sku;

async function newCart() {
  const r = await post("/store/carts", { region_id: regionId });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  return r.json.cart.id;
}
const lines = (cartId) => sql("SELECT id, variant_id, quantity, unit_price::numeric AS unit_price, metadata FROM cart_line_item WHERE cart_id = $1 AND deleted_at IS NULL ORDER BY created_at", [cartId]);
const add = (cartId, gs, quantity, extra = {}) => post(`/store/carts/${cartId}/line-items`, { variant_id: variant[sku(gs)].id, quantity, ...extra });
async function available(gs) {
  const r = await get(`/store/products?handle=${spec(gs).handle}&region_id=${regionId}&fields=*variants,+variants.inventory_quantity`);
  return r.json.products[0].variants[0].inventory_quantity;
}
async function readyForCheckout(cartId) {
  const n = ++seq;
  const address = { first_name: "M2", last_name: `Client${n}`, address_1: "1 Test Street", city: "Lahore", province: "Punjab", postal_code: "54000", country_code: "pk", phone: "+920000000000" };
  let r = await post(`/store/carts/${cartId}`, { email: `m2test+client-${RUN}-${n}@example.test`, shipping_address: address, billing_address: address });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  r = await post(`/store/carts/${cartId}/shipping-methods`, { option_id: shippingOptionId });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  r = await post("/store/payment-collections", { cart_id: cartId });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  r = await post(`/store/payment-collections/${r.json.payment_collection.id}/payment-sessions`, { provider_id: "pp_system_default" });
  assert.equal(r.status, 200, JSON.stringify(r.json));
}

before(async () => {
  assert.ok(KEY && DB_URL, "launcher must provide the test key and database URL");
  const regions = await get("/store/regions");
  assert.equal(regions.status, 200);
  regionId = regions.json.regions[0].id;
  for (const p of EXPECT.products) {
    const r = await get(`/store/products?handle=${p.handle}&region_id=${regionId}&fields=*variants,*variants.calculated_price,+variants.inventory_quantity,*variants.options,*images,*categories,*type,+metadata,+thumbnail`);
    assert.equal(r.status, 200, JSON.stringify(r.json));
    assert.equal(r.json.products.length, 1, `${p.gs_id} must be listed once (run: npm run m2test -- client apply)`);
    products[p.gs_id] = r.json.products[0];
    for (const v of r.json.products[0].variants) variant[v.sku] = v;
    assert.equal(variant[p.sku].inventory_quantity, p.stock, `${p.sku} available stock must equal the spec at the start (run: npm run m2test -- client apply --reset-stock)`);
  }
  const probe = await newCart();
  const so = await get(`/store/shipping-options?cart_id=${probe}`);
  shippingOptionId = so.json.shipping_options.sort((a, b) => a.amount - b.amount)[0].id;
});

describe("catalog structure (native Medusa standard products)", () => {
  test("the imported client products, identified by GS id, with provisional manifest titles", async () => {
    const rows = await sql("SELECT metadata->>'gs_id' AS gs, handle FROM product WHERE deleted_at IS NULL AND metadata->>'client_catalog' = 'true' ORDER BY 1");
    const inDb = rows.map((r) => r.gs);
    for (const s of EXPECT.products) assert.ok(inDb.includes(s.gs_id), `${s.gs_id} imported`);
    if (EXPECT.batches === "all") assert.deepEqual(inDb, EXPECT.products.map((p) => p.gs_id).sort(), "nothing outside the spec");
    assert.equal(new Set(inDb).size, inDb.length, "one product per GS id");
    for (const r of rows) assert.equal(r.handle, r.gs.toLowerCase(), "stable handle = GS id");
    for (const s of EXPECT.products) {
      const p = products[s.gs_id];
      assert.equal(p.title, s.title, "title from the active client manifest");
      assert.equal(s.title_status, "provisional");
      assert.equal(p.type?.value, EXPECT.productType);
      assert.deepEqual(p.categories.map((c) => c.name), [s.category]);
    }
  });

  test("every product is labelled test-only, provisional and not approved", async () => {
    for (const s of EXPECT.products) {
      const m = products[s.gs_id].metadata;
      assert.equal(m.kind, "standard");
      assert.equal(m.client_catalog, true);
      assert.equal(m.test_only, true);
      assert.equal(m.gs_id, s.gs_id);
      assert.equal(m.title_status, "provisional");
      assert.equal(m.specifications_status, "unconfirmed");
      assert.equal(m.publication_status, "not-approved");
      assert.equal(m.price_status, "synthetic-test");
      assert.equal(m.manifest_version, s.manifest_version);
      assert.equal(m.demo, undefined, "not a DEMO product");
      assert.equal(m.personalised, undefined, "never flagged personalised");
      assert.match(products[s.gs_id].description, /Not for sale/);
    }
  });

  test("one neutral test variant, synthetic PKR price, inventory managed, no backorders", async () => {
    for (const s of EXPECT.products) {
      const p = products[s.gs_id];
      assert.deepEqual(p.variants.map((v) => v.sku), [s.sku]);
      const v = variant[s.sku];
      assert.equal(v.calculated_price.calculated_amount, s.price, `${s.sku} server price`);
      assert.equal(v.calculated_price.currency_code, "pkr");
      assert.match(String(s.price), /^(\d)\1+$/, "synthetic repeated-digit price");
      assert.deepEqual(v.options.map((o) => o.value), [EXPECT.option.value]);
      assert.equal(v.manage_inventory, true);
      assert.equal(v.allow_backorder, false);
    }
  });

  test("no invented specifications: no material, dimensions, weight or origin; no design definitions", async () => {
    const claims = await sql("SELECT count(*)::int AS n FROM product WHERE deleted_at IS NULL AND metadata->>'client_catalog' = 'true' AND (weight IS NOT NULL OR length IS NOT NULL OR height IS NOT NULL OR width IS NOT NULL OR material IS NOT NULL OR origin_country IS NOT NULL OR hs_code IS NOT NULL OR mid_code IS NOT NULL)");
    assert.equal(claims[0].n, 0);
    const vclaims = await sql("SELECT count(*)::int AS n FROM product_variant v JOIN product p ON p.id = v.product_id WHERE v.deleted_at IS NULL AND p.metadata->>'client_catalog' = 'true' AND (v.weight IS NOT NULL OR v.material IS NOT NULL OR v.length IS NOT NULL OR v.ean IS NOT NULL OR v.upc IS NOT NULL OR v.barcode IS NOT NULL)");
    assert.equal(vclaims[0].n, 0);
    const d = await sql("SELECT style_code FROM design WHERE deleted_at IS NULL ORDER BY style_code");
    assert.deepEqual(d.map((r) => r.style_code), ["JS0001", "JS0002", "JS0003"]);
  });

  test("DEMO products and the client products stay separate", async () => {
    const demo = await sql("SELECT metadata->>'catalog_id' AS cid FROM product WHERE deleted_at IS NULL AND metadata->>'demo' = 'true' ORDER BY 1");
    assert.deepEqual(demo.map((r) => r.cid), ["DEMO-EAR-002", "DEMO-NCK-001", "DEMO-NCK-004", "DEMO-RNG-001", "DEMO-RNG-008"]);
    const both = await sql("SELECT count(*)::int AS n FROM product WHERE deleted_at IS NULL AND metadata->>'demo' = 'true' AND metadata->>'client_catalog' = 'true'");
    assert.equal(both[0].n, 0);
    for (const s of EXPECT.products) for (const i of products[s.gs_id].images) assert.ok(!i.url.includes("/catalog/img/"), "no DEMO catalog image on a client product");
  });
});

describe("client galleries (real photos from the vault manifest)", () => {
  test("galleries = the manifest photos in manifest order (one or more photos), primary photo first", async () => {
    let single = 0;
    let multi = 0;
    for (const s of EXPECT.products) {
      const p = products[s.gs_id];
      const urls = [...p.images].sort((a, b) => (a.rank ?? 0) - (b.rank ?? 0)).map((i) => i.url);
      assert.ok(s.gallery.length >= 1, `${s.gs_id} has at least one photo`);
      assert.deepEqual(urls, s.gallery.map((g) => g.url), `${s.gs_id} gallery order`);
      assert.deepEqual(p.metadata.gallery_photos, s.gallery.map((g) => g.photo));
      assert.deepEqual(p.metadata.gallery_roles, s.gallery.map((g) => g.role));
      assert.equal(p.thumbnail, s.thumbnail);
      assert.ok(p.thumbnail.includes(s.gallery[0].photo), "thumbnail is the primary (first) photo");
      if (s.gallery.length > 1 && s.gallery.some((g) => g.role === "product-shot")) assert.equal(s.gallery[0].role, "product-shot", `${s.gs_id}: product shot first`);
      s.gallery.length > 1 ? multi++ : single++;
    }
    if (EXPECT.batches === "all") assert.ok(single > 0 && multi > 0, "both single- and multi-photo products are covered");
  });

  test("images are served as WebP with the manifest checksum and the source aspect ratio", async () => {
    for (const s of EXPECT.products) {
      for (const g of s.gallery) {
        const r = await fetch(g.url);
        assert.equal(r.status, 200, g.url);
        assert.equal(r.headers.get("content-type"), "image/webp");
        assert.match(r.headers.get("cache-control") ?? "", /immutable/);
        const buf = Buffer.from(await r.arrayBuffer());
        assert.equal(createHash("sha256").update(buf).digest("hex"), g.sha256, "bytes = manifest derivative");
        const m = await sharp(buf).metadata();
        assert.equal(m.width, g.width);
        assert.ok(Math.abs(m.width / m.height - g.source_width / g.source_height) < 0.01, `${s.gs_id} keeps the source aspect ratio`);
        assert.ok(m.width <= g.source_width, "never upscaled");
        assert.ok(!g.url.includes("originals"), "originals are never referenced");
      }
    }
  });

  test("images load for the test storefront origin and are refused from a non-loopback address", async () => {
    const s = EXPECT.products[0];
    const r = await fetch(s.gallery[0].url, { headers: { Origin: "http://127.0.0.1:3001" } });
    assert.equal(r.status, 200);
    assert.ok(["*", "http://127.0.0.1:3001"].includes(r.headers.get("access-control-allow-origin") ?? ""));
    const lan = Object.values(os.networkInterfaces()).flat().find((i) => i && i.family === "IPv4" && !i.internal)?.address;
    if (lan) {
      const u = new URL(s.gallery[0].url);
      const viaLan = await fetch(`http://${lan}:${u.port}${u.pathname}`, { headers: { Host: "127.0.0.1" } }).catch(() => ({ status: 0 }));
      assert.notEqual(viaLan.status, 200, "client photos are not served to non-loopback peers");
    }
  });
});

describe("availability and carts (real Medusa workflows)", () => {
  test("store API reports the test stock per product", async () => {
    for (const s of EXPECT.products) assert.equal(variant[s.sku].inventory_quantity, s.stock, s.sku);
  });

  test("a product with zero stock cannot be added", async (t) => {
    const zero = EXPECT.products.find((p) => p.stock === 0);
    if (!zero) return t.skip("no zero-stock product in this batch selection");
    const cart = await newCart();
    const r = await add(cart, zero.gs_id, 1);
    assert.ok(r.status >= 400, `${zero.gs_id} (stock 0) refused, got ${r.status}`);
    assert.equal((await lines(cart)).length, 0);
  });

  test("add to cart uses the server price; quantity updates work", async () => {
    const cart = await newCart();
    assert.equal((await add(cart, "GS-EAR-003", 1)).status, 200);
    let [l] = await lines(cart);
    assert.equal(Number(l.unit_price), 11111);
    assert.equal((await post(`/store/carts/${cart}/line-items/${l.id}`, { quantity: 3 })).status, 200);
    [l] = await lines(cart);
    assert.equal(l.quantity, 3);
    assert.equal((await post(`/store/carts/${cart}/line-items/${l.id}`, { quantity: 1 })).status, 200);
    assert.equal((await lines(cart))[0].quantity, 1);
    const del = await call("DELETE", `/store/carts/${cart}/line-items/${l.id}`);
    assert.equal(del.status, 200);
    assert.equal((await lines(cart)).length, 0);
  });

  test("quantity limit: up to stock allowed, beyond stock refused (add and update)", async () => {
    const cart = await newCart();
    assert.ok((await add(cart, "GS-EAR-004", 4)).status >= 400, "4 > stock 3 refused");
    assert.equal((await add(cart, "GS-EAR-004", 3)).status, 200);
    const [l] = await lines(cart);
    const up = await post(`/store/carts/${cart}/line-items/${l.id}`, { quantity: 4 });
    assert.ok(up.status >= 400, `update beyond stock must fail (got ${up.status})`);
    assert.equal((await lines(cart))[0].quantity, 3);
  });

  test("multi-product cart totals the server prices", async () => {
    const cart = await newCart();
    for (const [gs, q] of [["GS-EAR-013", 1], ["GS-EAR-014", 2], ["GS-NCK-001", 1]]) assert.equal((await add(cart, gs, q)).status, 200);
    const ls = await lines(cart);
    assert.equal(ls.reduce((s, l) => s + Number(l.unit_price) * l.quantity, 0), 55555 + 2 * 66666 + 99999);
  });

  test("checkout reserves stock; the single unit sells out for the next shopper; email goes to the outbox only", async () => {
    const before = existsSync(OUTBOX) ? readdirSync(OUTBOX).length : 0;
    const cart = await newCart();
    assert.equal((await add(cart, "GS-EAR-016", 1)).status, 200);
    await readyForCheckout(cart);
    const c = await post(`/store/carts/${cart}/complete`);
    assert.equal(c.json?.type, "order", JSON.stringify(c.json));
    assert.equal(await available("GS-EAR-016"), 0);
    const next = await newCart();
    assert.ok((await add(next, "GS-EAR-016", 1)).status >= 400, "sold-out product refused");
    // Notifications: only the file outbox provider exists; the order email lands there.
    let after = before;
    for (let i = 0; i < 20 && after <= before; i++) {
      await new Promise((r) => setTimeout(r, 250));
      after = existsSync(OUTBOX) ? readdirSync(OUTBOX).length : 0;
    }
    assert.ok(after > before, "order notification written to .outbox-m2test (never sent)");
    const providers = await sql("SELECT id FROM notification_provider ORDER BY id");
    assert.deepEqual(providers.map((p) => p.id), ["outbox"], "file outbox is the only notification provider");
  });
});

describe("client products with the M2.2 cart security in place", () => {
  test("mixed cart: personalised ring + client product checks out with the right total", async () => {
    const cart = await newCart();
    assert.equal((await post("/store/designs/JS0001/cart-items", { cart_id: cart, config: { metal: "SS", stones: { s1: "S-RUBY" }, size: 8 } })).status, 200);
    assert.equal((await add(cart, "GS-EAR-007", 2)).status, 200);
    await readyForCheckout(cart);
    const c = await post(`/store/carts/${cart}/complete`);
    assert.equal(c.json?.type, "order", JSON.stringify(c.json));
    const items = c.json.order.items;
    assert.equal(items.reduce((s, i) => s + Number(i.unit_price) * Number(i.quantity), 0), 12900 + 2 * 33333);
    const std = items.find((i) => i.variant_id === variant[sku("GS-EAR-007")].id);
    assert.ok(!std.metadata || Object.keys(std.metadata).length === 0, "standard order line carries no trusted metadata");
    const ring = items.find((i) => i.variant_id !== variant[sku("GS-EAR-007")].id);
    assert.equal(ring.metadata?.style_code, "JS0001", "personalised line keeps its server-written design");
  });

  test("client lines cannot carry personalised/trusted metadata", async () => {
    const cart = await newCart();
    const r = await add(cart, "GS-EAR-007", 1, { metadata: { style_code: "JS0001", design: { metal: "14KY" } } });
    assert.ok(r.status >= 400 && r.status < 500, `status ${r.status}`);
    assert.equal((await lines(cart)).length, 0);
  });

  test("browser-supplied price is refused", async () => {
    const cart = await newCart();
    const r = await add(cart, "GS-EAR-007", 1, { unit_price: 1 });
    assert.equal(r.status, 400);
    assert.equal((await lines(cart)).length, 0);
  });

  test("no real payment path: only the system test provider, test backend bound to loopback", async () => {
    const pp = await sql("SELECT id FROM payment_provider WHERE is_enabled ORDER BY id");
    assert.deepEqual(pp.map((p) => p.id), ["pp_system_default"]);
    const lan = Object.values(os.networkInterfaces()).flat().find((i) => i && i.family === "IPv4" && !i.internal)?.address;
    if (lan) {
      const r = await fetch(`http://${lan}:9001/health`, { signal: AbortSignal.timeout(3000) }).catch(() => null);
      assert.equal(r, null, "test backend is not reachable from the network");
    }
  });
});

describe("test-data privacy (synthetic details only)", () => {
  test("the test backend refuses non-example.test addresses on carts and customer sign-up", async () => {
    const realLooking = "someone@example.com"; // RFC 2606 domain, still not the reserved .test TLD
    const created = await post("/store/carts", { region_id: regionId, email: realLooking });
    assert.equal(created.status, 400, "create cart with a non-.test email refused");
    assert.match(created.json?.message ?? "", /example\.test/);
    const cart = await newCart();
    const upd = await post(`/store/carts/${cart}`, { email: realLooking });
    assert.equal(upd.status, 400, "update cart email refused");
    const ok = await post(`/store/carts/${cart}`, { email: `m2test+privacy-${RUN}@example.test` });
    assert.equal(ok.status, 200, "synthetic address accepted");
    const cust = await post("/store/customers", { email: realLooking, first_name: "Test" });
    assert.ok(cust.status === 400 || cust.status === 401, `customer sign-up with a non-.test email refused (got ${cust.status})`);
    const [{ n }] = await sql("SELECT count(*)::int AS n FROM customer WHERE email NOT LIKE '%@example.test'");
    assert.equal(n, 0, "no non-synthetic customers exist");
  });
});
