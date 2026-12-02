/**
 * THEGEMSUTRA - photo-based personalisation (synthetic fixtures): route, server pricing, cart,
 * tampering, checkout integrity, order + workshop data. ISOLATED TEST ENVIRONMENT ONLY.
 *
 *   npm run m2test -- photo-fixtures   (once)
 *   npm run m2test -- photo-test
 *
 * Requests go only to http://127.0.0.1:9001; direct database changes (to simulate tampering) go
 * only to jemsutra_m2test on :5433 with identity + sentinel re-checked. Synthetic data only.
 */
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { before, describe, test } from "node:test";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const { Client } = createRequire(path.join(ROOT, "apps", "backend", "package.json"))("pg");
const BASE = "http://127.0.0.1:9001";
const KEY = process.env.M2TEST_PUBLISHABLE_KEY ?? "";
const DB_URL = process.env.M2TEST_DATABASE_URL ?? "";
const SENTINEL = "thegemsutra:m2-commerce-test:isolated";
const OUTBOX = path.join(ROOT, "apps", "backend", ".outbox-m2test");
const RUN = Date.now().toString(36);
const NAME = "test-photo-name-necklace";
const INITIAL = "test-photo-initial-pendant";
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
const variantOf = {};
async function newCart() {
  const r = await post("/store/carts", { region_id: regionId });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  return r.json.cart.id;
}
const lines = (cartId) => sql("SELECT id, variant_id, quantity, unit_price::numeric AS unit_price, metadata FROM cart_line_item WHERE cart_id = $1 AND deleted_at IS NULL ORDER BY created_at", [cartId]);
const addPhoto = (cartId, handle, values, extra = {}) => post(`/store/photo-personalisation/${handle}/cart-items`, { cart_id: cartId, values, ...extra });
async function readyForCheckout(cartId) {
  const n = ++seq;
  const address = { first_name: "M2", last_name: `Photo${n}`, address_1: "1 Test Street", city: "Lahore", province: "Punjab", postal_code: "54000", country_code: "pk", phone: "+920000000000" };
  let r = await post(`/store/carts/${cartId}`, { email: `m2test+photo-${RUN}-${n}@example.test`, shipping_address: address, billing_address: address });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  r = await post(`/store/carts/${cartId}/shipping-methods`, { option_id: shippingOptionId });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  r = await post("/store/payment-collections", { cart_id: cartId });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  r = await post(`/store/payment-collections/${r.json.payment_collection.id}/payment-sessions`, { provider_id: "pp_system_default" });
  assert.equal(r.status, 200, JSON.stringify(r.json));
}
const complete = (cartId) => post(`/store/carts/${cartId}/complete`);
const orderFor = async (cartId) => (await sql("SELECT order_id FROM order_cart WHERE cart_id = $1 AND deleted_at IS NULL", [cartId]))[0]?.order_id ?? null;

before(async () => {
  assert.ok(KEY && DB_URL, "launcher must provide the test key and database URL");
  regionId = (await get("/store/regions")).json.regions[0].id;
  for (const h of [NAME, INITIAL]) {
    const r = await get(`/store/products?handle=${h}&fields=*variants`);
    assert.equal(r.json.products.length, 1, `${h} fixture missing (run: npm run m2test -- photo-fixtures)`);
    variantOf[h] = r.json.products[0].variants[0].id;
  }
  const probe = await newCart();
  shippingOptionId = (await get(`/store/shipping-options?cart_id=${probe}`)).json.shipping_options.sort((a, b) => a.amount - b.amount)[0].id;
});

describe("definition and server pricing", () => {
  test("the fixture's public definition is served; unknown and client handles are not", async () => {
    const r = await get(`/store/photo-personalisation/${NAME}`);
    assert.equal(r.status, 200);
    assert.equal(r.json.preview, "photo-sample");
    assert.deepEqual(r.json.definition.fields.map((f) => f.key), ["name", "chain"]);
    assert.equal(r.json.definition.evidence, undefined, "evidence details are not exposed");
    for (const h of ["test-photo-nope", "gs-nck-002", "twin-hearts-birthstone-ring", "..%2F..%2Fetc"]) assert.equal((await get(`/store/photo-personalisation/${h}`)).status, 404, h);
  });

  test("price route: valid choices priced by the server; invalid characters explained", async () => {
    let r = await post(`/store/photo-personalisation/${NAME}/price`, { values: { name: "  Sara  ", chain: "C45" } });
    assert.deepEqual({ ok: r.json.ok, total: r.json.price.total, name: r.json.values.name }, { ok: true, total: 5300, name: "Sara" });
    r = await post(`/store/photo-personalisation/${NAME}/price`, { values: { name: "مریم", chain: "C40" } });
    assert.equal(r.json.price.total, 5000, "Arabic name accepted");
    for (const name of ["Sara1", "Sara😀", "S", "Abcdefghijk", "Sa‮ra"]) {
      r = await post(`/store/photo-personalisation/${NAME}/price`, { values: { name, chain: "C40" } });
      assert.equal(r.json.ok, false, JSON.stringify(name));
      assert.ok(r.json.errors.name, `error for ${JSON.stringify(name)}`);
    }
    r = await post(`/store/photo-personalisation/${INITIAL}/price`, { values: { letter: "ع" } });
    assert.equal(r.json.ok, false, "a letter outside the confirmed list is refused");
    r = await post(`/store/photo-personalisation/${INITIAL}/price`, { values: { letter: "س", back: "2026" } });
    assert.equal(r.json.price.total, 4500, "engraving surcharge from the definition");
  });
});

describe("cart integration", () => {
  test("adds one line with server price and the exact validated configuration", async () => {
    const cart = await newCart();
    const r = await addPhoto(cart, NAME, { name: " Sara ", chain: "C45" }, { unit_price: 1, metadata: { photo_personalisation: { unit_price: 1 } } });
    assert.equal(r.status, 200, JSON.stringify(r.json));
    const [l] = await lines(cart);
    assert.equal(l.quantity, 1);
    assert.equal(Number(l.unit_price), 5300, "browser-supplied price ignored");
    const p = l.metadata.photo_personalisation;
    assert.deepEqual(p.values, { name: "Sara", chain: "C45" });
    assert.equal(p.preview, "photo-sample");
    assert.deepEqual(l.metadata.design_summary, [["Name", "Sara"], ["Chain length", "45 cm"]]);
    assert.deepEqual(l.metadata.engraving_lines, [["Name", "Sara"]]);
    assert.match(l.metadata.image_url, /\/catalog\/img\//);
    assert.match(l.metadata.line_ref, /^[0-9a-f-]{36}$/);
  });

  test("invalid values are refused and nothing is added", async () => {
    const cart = await newCart();
    for (const values of [{ name: "Sara!", chain: "C40" }, { name: "Sara", chain: "C99" }, { name: "Sara", chain: "C40", price: 1 }, {}]) {
      const r = await addPhoto(cart, NAME, values);
      assert.equal(r.status, 400, JSON.stringify(values));
    }
    assert.equal((await lines(cart)).length, 0);
  });

  test("standard cart routes cannot add or change a photo-personalised product", async () => {
    const cart = await newCart();
    const add = await post(`/store/carts/${cart}/line-items`, { variant_id: variantOf[NAME], quantity: 1 });
    assert.ok(add.status >= 400, `standard add refused (${add.status})`);
    const forged = await post(`/store/carts/${cart}/line-items`, { variant_id: variantOf[NAME], quantity: 1, metadata: { photo_personalisation: { values: { name: "Sara" } } } });
    assert.ok(forged.status >= 400, "forged metadata refused");
    assert.equal((await post("/store/carts", { region_id: regionId, items: [{ variant_id: variantOf[NAME], quantity: 1 }] })).status >= 400, true, "create-cart with item refused");
    await addPhoto(cart, NAME, { name: "Ali", chain: "C40" });
    const [l] = await lines(cart);
    const meta = await post(`/store/carts/${cart}/line-items/${l.id}`, { quantity: 1, metadata: { photo_personalisation: { values: { name: "Zed" } } } });
    assert.ok(meta.status >= 400, "metadata change refused");
    const qty = await post(`/store/carts/${cart}/line-items/${l.id}`, { quantity: 3 });
    assert.ok(qty.status >= 400, "quantity change refused");
    const [after] = await lines(cart);
    assert.deepEqual([after.quantity, after.metadata.photo_personalisation.values.name], [1, "Ali"]);
    assert.equal((await post(`/store/carts/${cart}/line-items/${l.id}`, { quantity: 0 })).status, 200, "removal (quantity 0) allowed");
  });

  test("modify item replaces the line in the same cart; another cart's line cannot be replaced", async () => {
    const cart = await newCart();
    await addPhoto(cart, INITIAL, { letter: "A" });
    const [l] = await lines(cart);
    const r = await addPhoto(cart, INITIAL, { letter: "م", back: "Forever 26" }, { replace_line_id: l.id });
    assert.equal(r.status, 200, JSON.stringify(r.json));
    const ls = await lines(cart);
    assert.equal(ls.length, 1);
    assert.deepEqual(ls[0].metadata.photo_personalisation.values, { letter: "م", back: "Forever 26" });
    assert.equal(Number(ls[0].unit_price), 4500);
    const other = await newCart();
    const cross = await addPhoto(other, INITIAL, { letter: "B" }, { replace_line_id: ls[0].id });
    assert.equal(cross.status, 404, "cross-cart replace refused");
    assert.equal((await lines(cart)).length, 1, "the original cart's line survives");
  });
});

describe("checkout integrity (data corrupted directly in the TEST database)", () => {
  const corrupt = async (label, mutate) => {
    const cart = await newCart();
    await addPhoto(cart, NAME, { name: "Sara", chain: "C45" });
    const [l] = await lines(cart);
    await mutate(l);
    await readyForCheckout(cart);
    const r = await complete(cart);
    assert.notEqual(r.json?.type, "order", `${label}: checkout must be refused`);
    assert.equal(await orderFor(cart), null, `${label}: no order created`);
  };
  test("lowered unit price blocks checkout", () => corrupt("price", (l) => sql("UPDATE cart_line_item SET unit_price = 1, raw_unit_price = '{\"value\":\"1\",\"precision\":20}' WHERE id = $1", [l.id])));
  test("altered name (stored values) blocks checkout", () =>
    corrupt("values", (l) => sql(`UPDATE cart_line_item SET metadata = jsonb_set(metadata, '{photo_personalisation,values,name}', '"Zara"') WHERE id = $1`, [l.id])));
  test("altered workshop text blocks checkout", () =>
    corrupt("engraving", (l) => sql(`UPDATE cart_line_item SET metadata = jsonb_set(metadata, '{engraving_lines}', '[["Name","Zara"]]') WHERE id = $1`, [l.id])));
  test("cheaper chain swapped in blocks checkout", () =>
    corrupt("chain", (l) => sql(`UPDATE cart_line_item SET metadata = jsonb_set(metadata, '{photo_personalisation,values,chain}', '"C40"') WHERE id = $1`, [l.id])));
  test("quantity raised blocks checkout", () => corrupt("quantity", (l) => sql("UPDATE cart_line_item SET quantity = 3 WHERE id = $1", [l.id])));
  test("missing personalisation data blocks checkout", () => corrupt("missing", (l) => sql(`UPDATE cart_line_item SET metadata = metadata - 'photo_personalisation' WHERE id = $1`, [l.id])));
});

describe("order, confirmation and workshop data", () => {
  test("mixed order (photo-personalised + designer ring + standard) completes with exact details", async () => {
    const cart = await newCart();
    assert.equal((await addPhoto(cart, NAME, { name: "مریم", chain: "C40" })).status, 200);
    assert.equal((await addPhoto(cart, INITIAL, { letter: "S", back: "Ali 2026" })).status, 200);
    assert.equal((await post("/store/designs/JS0001/cart-items", { cart_id: cart, config: { metal: "SS", stones: { s1: "S-RUBY" }, size: 8 } })).status, 200);
    const std = (await get("/store/products?handle=gs-ear-003&fields=*variants")).json.products[0]?.variants[0]?.id;
    if (std) assert.equal((await post(`/store/carts/${cart}/line-items`, { variant_id: std, quantity: 1 })).status, 200);
    await readyForCheckout(cart);
    const before = existsSync(OUTBOX) ? readdirSync(OUTBOX).length : 0;
    const r = await complete(cart);
    assert.equal(r.json?.type, "order", JSON.stringify(r.json));
    const items = r.json.order.items;
    const name = items.find((i) => i.metadata?.photo_personalisation?.values?.name === "مریم");
    const initial = items.find((i) => i.metadata?.photo_personalisation?.values?.letter === "S");
    assert.ok(name && initial, "both photo-personalised lines on the order");
    assert.deepEqual(name.metadata.engraving_lines, [["Name", "مریم"]], "workshop text exact (Arabic)");
    assert.deepEqual(initial.metadata.engraving_lines, [["Initial", "S"], ["Back engraving", "Ali 2026"]]);
    assert.equal(Number(name.unit_price), 5000);
    assert.equal(Number(initial.unit_price), 4500);
    assert.ok(items.some((i) => i.metadata?.style_code === "JS0001"), "designer ring line unchanged");
    // confirmation email (outbox file, never sent): order-aware wording + the personalisation summary
    let mail = null;
    for (let i = 0; i < 40 && !mail; i++) {
      await new Promise((res) => setTimeout(res, 250));
      const files = existsSync(OUTBOX) ? readdirSync(OUTBOX).map((f) => path.join(OUTBOX, f)).filter((f) => statSync(f).isFile()) : [];
      if (files.length > before) mail = files.map((f) => readFileSync(f, "utf8")).find((t) => t.includes(`Order #${r.json.order.display_id}`)) ?? null;
    }
    assert.ok(mail, "confirmation email written to the outbox");
    assert.match(mail, /personalised pieces have been sent to our workshop/);
    assert.ok(mail.includes("مریم") && mail.includes("Back engraving"), "email shows the exact personalisation");
  });
});
