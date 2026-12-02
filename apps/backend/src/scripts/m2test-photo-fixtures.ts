/**
 * M2 TEST ENVIRONMENT ONLY - synthetic photo-personalised products (test fixtures).
 * Run through the launcher: `npm run m2test -- photo-fixtures`.
 *
 * SYNTHETIC: these are NOT client products and their options are NOT manufacturer-confirmed. They
 * exist to exercise the photo-personalisation route, cart, checkout integrity and workshop data.
 * Example photos are temporary DEMO catalog test images (never client photographs).
 * Idempotent: creates missing products, updates existing ones by handle (never touches others).
 */
import type { ExecArgs } from "@medusajs/framework/types";
import { ContainerRegistrationKeys, Modules, ProductStatus } from "@medusajs/framework/utils";
import { createProductTypesWorkflow, createProductsWorkflow, updateProductVariantsWorkflow, updateProductsWorkflow } from "@medusajs/medusa/core-flows";
import { validatePersonalisationDef, type PhotoPersonalisationDef } from "@jemsutra/design-engine";
import { assertM2TestDatabase } from "../lib/m2test-guard";

const IMAGE = (process.env.IMAGE_SERVICE_URL ?? "http://localhost:4100").replace(/\/$/, "");
const demoImage = (asset: string) => `${IMAGE}/catalog/img/${asset}/full.webp?w=1000`;
const EVIDENCE = { by: "Synthetic test fixture", date: "2026-12-02", reference: "M2 test fixture - not a client product, not manufacturer-confirmed" };
const DESCRIPTION =
  "SYNTHETIC TEST FIXTURE for local testing of photo-based personalisation. Not a real product and not for sale. The photo is an example only - it does not show your personalised piece.";

interface Fixture {
  handle: string;
  title: string;
  sku: string;
  asset: string;
  def: PhotoPersonalisationDef;
}

const FIXTURES: Fixture[] = [
  {
    handle: "test-photo-name-necklace",
    title: "Synthetic name necklace (test fixture)",
    sku: "TEST-PHOTO-NAME-MTO",
    asset: "img_d9b02635124b5710",
    def: {
      productId: "TEST-PHOTO-NAME",
      version: 1,
      status: "confirmed",
      evidence: EVIDENCE,
      basePrice: 5000,
      fields: [
        { kind: "text", key: "name", label: "Name", script: "latin-or-arabic", minLength: 2, maxLength: 10, required: true },
        { kind: "choice", key: "chain", label: "Chain length", required: true, options: [{ code: "C40", name: "40 cm" }, { code: "C45", name: "45 cm", price: 300 }] },
      ],
    },
  },
  {
    handle: "test-photo-initial-pendant",
    title: "Synthetic initial pendant (test fixture)",
    sku: "TEST-PHOTO-INITIAL-MTO",
    asset: "img_3c9c89031a864398",
    def: {
      productId: "TEST-PHOTO-INITIAL",
      version: 1,
      status: "confirmed",
      evidence: EVIDENCE,
      basePrice: 4000,
      fields: [
        { kind: "letter", key: "letter", label: "Initial", required: true, letters: ["A", "B", "M", "S", "Z", "م", "ن", "س"] },
        { kind: "engraving", key: "back", label: "Back engraving", script: "latin-or-arabic", maxLength: 12, allowDigits: true, price: 500 },
      ],
    },
  },
];

export default async function photoFixtures({ container }: ExecArgs) {
  await assertM2TestDatabase();
  if (process.env.M2TEST_WRITES !== "allowed-by-launcher") throw new Error("REFUSED: run through `npm run m2test -- photo-fixtures`.");
  for (const f of FIXTURES) {
    const issues = validatePersonalisationDef(f.def);
    if (issues.length) throw new Error(`${f.handle}: invalid definition: ${issues.map((i) => `${i.field} ${i.message}`).join("; ")}`);
  }
  const query = container.resolve(ContainerRegistrationKeys.QUERY);
  const { data: types } = await query.graph({ entity: "product_type", fields: ["id"], filters: { value: "Photo-personalised (synthetic test)" } });
  let typeId = (types[0] as { id: string } | undefined)?.id;
  if (!typeId) typeId = (await createProductTypesWorkflow(container).run({ input: { product_types: [{ value: "Photo-personalised (synthetic test)" }] } })).result[0]!.id;
  const { data: cats } = await query.graph({ entity: "product_category", fields: ["id", "name"], filters: { name: "Necklaces" } });
  const categoryId = (cats[0] as { id: string } | undefined)?.id;
  if (!categoryId) throw new Error('category "Necklaces" missing');
  const [channel] = await container.resolve(Modules.SALES_CHANNEL).listSalesChannels({ name: "Default Sales Channel" });
  const [profile] = await container.resolve(Modules.FULFILLMENT).listShippingProfiles({ type: "default" });

  for (const f of FIXTURES) {
    const metadata = { kind: "photo-personalised", personalised: true, photo_personalised: true, test_only: true, synthetic_fixture: true, photo_personalisation: f.def };
    const fields = {
      title: f.title,
      description: DESCRIPTION,
      status: ProductStatus.PUBLISHED,
      type_id: typeId,
      category_ids: [categoryId],
      thumbnail: demoImage(f.asset),
      images: [{ url: demoImage(f.asset) }],
      metadata,
    };
    const { data: existing } = await query.graph({ entity: "product", fields: ["id", "handle", "metadata", "variants.id", "variants.sku"], filters: { handle: f.handle } });
    const cur = existing[0] as { id: string; metadata?: Record<string, unknown> | null; variants?: { id: string; sku?: string | null }[] } | undefined;
    if (cur && cur.metadata?.synthetic_fixture !== true) throw new Error(`REFUSED: ${f.handle} exists and is not a synthetic fixture`);
    if (!cur) {
      await createProductsWorkflow(container).run({
        input: {
          products: [
            {
              ...fields,
              handle: f.handle,
              shipping_profile_id: profile?.id,
              sales_channels: channel ? [{ id: channel.id }] : [],
              options: [{ title: "Made to order", values: ["Personalised"] }],
              variants: [{ title: "Personalised", sku: f.sku, manage_inventory: false, allow_backorder: false, options: { "Made to order": "Personalised" }, prices: [{ amount: f.def.basePrice, currency_code: "pkr" }] }],
            },
          ],
        },
      });
      console.log(`  CREATE ${f.handle}`);
    } else {
      await updateProductsWorkflow(container).run({ input: { selector: { id: cur.id }, update: fields } });
      const v = cur.variants?.find((x) => x.sku === f.sku);
      if (v) await updateProductVariantsWorkflow(container).run({ input: { selector: { id: v.id }, update: { manage_inventory: false, prices: [{ amount: f.def.basePrice, currency_code: "pkr" }] } } });
      console.log(`  UPDATE ${f.handle}`);
    }
  }
  console.log("Done: synthetic photo-personalisation fixtures ready (test database only).");
}
