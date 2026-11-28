import { describe, expect, it } from "vitest";
import {
  availability,
  cartErrorMessage,
  clampQuantity,
  findVariant,
  fromPrice,
  initialSelection,
  isClientTestProduct,
  maxQuantity,
  optionValueState,
  productAvailability,
  toShopProduct,
  type StoreProductRaw,
} from "./shop-shared";

/* Synthetic Store API shapes only. */
const raw = (over: Partial<StoreProductRaw> = {}): StoreProductRaw => ({
  id: "prod_1",
  handle: "gs-ear-003",
  title: "Test earrings",
  thumbnail: "http://localhost:4100/client-catalog/img/ph_a/w800-x.webp",
  metadata: { kind: "standard", client_catalog: true, test_only: true, gs_id: "GS-EAR-003", title_status: "provisional", price_status: "synthetic-test" },
  categories: [{ name: "Earrings" }],
  images: [
    { url: "http://localhost:4100/b.webp", rank: 1 },
    { url: "http://localhost:4100/a.webp", rank: 0 },
  ],
  options: [{ id: "opt_1", title: "Test option" }],
  variants: [{ id: "var_1", title: "Test option Standard", sku: "GS-EAR-003-T1", manage_inventory: true, allow_backorder: false, inventory_quantity: 5, options: [{ value: "Standard", option_id: "opt_1" }], calculated_price: { calculated_amount: 11111, currency_code: "pkr" } }],
  ...over,
});

describe("toShopProduct", () => {
  it("maps server prices, stock, labels and the gallery in rank order", () => {
    const p = toShopProduct(raw());
    expect(p.images.map((i) => i.url)).toEqual(["http://localhost:4100/a.webp", "http://localhost:4100/b.webp"]);
    expect(p.images[0]!.alt).toMatch(/photo 1 of 2/);
    expect(p.variants[0]).toMatchObject({ price: 11111, currency: "PKR", available: 5, managed: true, options: [{ option: "Test option", value: "Standard" }] });
    expect(p.labels).toEqual({ testOnly: true, titleProvisional: true, priceSynthetic: true, gsId: "GS-EAR-003" });
    expect(p.category).toBe("Earrings");
  });
  it("drops duplicate image URLs and never invents images", () => {
    expect(toShopProduct(raw({ images: [{ url: "x", rank: 0 }, { url: "x", rank: 1 }] })).images).toHaveLength(1);
    expect(toShopProduct(raw({ images: [] })).images).toHaveLength(0);
  });
  it("only importer-labelled products are client test listings", () => {
    expect(isClientTestProduct(raw())).toBe(true);
    expect(isClientTestProduct(raw({ metadata: { client_catalog: true } }))).toBe(false);
    expect(isClientTestProduct(raw({ metadata: { demo: true } }))).toBe(false);
    expect(isClientTestProduct(raw({ metadata: null }))).toBe(false);
  });
});

describe("availability and quantities", () => {
  it("labels stock levels from Medusa", () => {
    const v = toShopProduct(raw()).variants[0]!;
    expect(availability(v)).toEqual({ state: "in", label: "In stock" });
    expect(availability({ ...v, available: 2 })).toEqual({ state: "low", label: "Only 2 left" });
    expect(availability({ ...v, available: 0 }).state).toBe("out");
    expect(availability({ ...v, price: null }).state).toBe("out");
    expect(maxQuantity({ ...v, managed: false })).toBe(Number.POSITIVE_INFINITY);
    expect(maxQuantity({ ...v, available: -3 })).toBe(-3); // mapper clamps to 0; raw helper doesn't hide it
  });
  it("clamps quantities to 1..max", () => {
    expect(clampQuantity(0, 5)).toBe(1);
    expect(clampQuantity(9, 5)).toBe(5);
    expect(clampQuantity(Number.NaN, 5)).toBe(1);
    expect(clampQuantity(3.7, 5)).toBe(3);
    expect(clampQuantity(4, Number.POSITIVE_INFINITY)).toBe(4);
  });
  it("negative inventory from the API is shown as zero", () => {
    expect(toShopProduct(raw({ variants: [{ ...raw().variants![0]!, inventory_quantity: -2 }] })).variants[0]!.available).toBe(0);
  });
});

describe("multi-variant support (future confirmed options)", () => {
  const multi = toShopProduct(
    raw({
      options: [{ id: "o1", title: "Finish" }, { id: "o2", title: "Length" }],
      variants: [
        { id: "v1", sku: "A", inventory_quantity: 0, manage_inventory: true, options: [{ value: "Gold", option_id: "o1" }, { value: "40cm", option_id: "o2" }], calculated_price: { calculated_amount: 22222, currency_code: "pkr" } },
        { id: "v2", sku: "B", inventory_quantity: 4, manage_inventory: true, options: [{ value: "Gold", option_id: "o1" }, { value: "45cm", option_id: "o2" }], calculated_price: { calculated_amount: 33333, currency_code: "pkr" } },
        { id: "v3", sku: "C", inventory_quantity: 2, manage_inventory: true, options: [{ value: "Silver", option_id: "o1" }, { value: "40cm", option_id: "o2" }], calculated_price: { calculated_amount: 11111, currency_code: "pkr" } },
      ],
    }),
  );
  it("starts on a purchasable variant and finds variants by options", () => {
    expect(initialSelection(multi)).toEqual({ Finish: "Gold", Length: "45cm" });
    expect(findVariant(multi, { Finish: "Silver", Length: "40cm" })?.id).toBe("v3");
    expect(findVariant(multi, { Finish: "Silver", Length: "45cm" })).toBeUndefined();
  });
  it("marks sold-out and impossible option values", () => {
    expect(optionValueState(multi, { Finish: "Gold" }, "Length", "40cm")).toBe("out");
    expect(optionValueState(multi, { Finish: "Silver" }, "Length", "45cm")).toBe("none");
    expect(optionValueState(multi, { Finish: "Gold" }, "Length", "45cm")).toBe("ok");
  });
  it("listing price = lowest purchasable price, flagged as varying", () => {
    expect(fromPrice(multi)).toEqual({ amount: 11111, currency: "PKR", varies: true });
    expect(productAvailability(multi).state).toBe("in");
  });
});

describe("cartErrorMessage", () => {
  it("explains stock refusals without exposing internals", () => {
    expect(cartErrorMessage(400, "Some variant does not have the required inventory", 0)).toMatch(/sold out/);
    expect(cartErrorMessage(400, "Variant does not have the required inventory", 2)).toMatch(/Only 2 available/);
    expect(cartErrorMessage(400, "insufficient stock")).toMatch(/enough stock/);
    expect(cartErrorMessage(500, "TypeError at /app/node_modules/x.js")).not.toMatch(/node_modules/);
    expect(cartErrorMessage(400, "Invalid request: unknown field")).not.toMatch(/field/);
  });
});
