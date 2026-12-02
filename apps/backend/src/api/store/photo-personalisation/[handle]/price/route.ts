import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { normalisePersonalisation, pricePersonalisation, summarisePersonalisation } from "@jemsutra/design-engine";
import { loadPhotoProductByHandle } from "../../../../../lib/photo-personalisation";

/**
 * POST /store/photo-personalisation/:handle/price  { values }
 * Server validation + price for the current choices (nothing is stored). The storefront shows
 * this price; the cart route recalculates it independently.
 */
export async function POST(req: MedusaRequest<{ values?: unknown }>, res: MedusaResponse) {
  const product = await loadPhotoProductByHandle(req.scope, req.params.handle);
  if (!product) {
    res.status(404).json({ message: "Unknown personalised product." });
    return;
  }
  const n = normalisePersonalisation(product.def, req.body?.values ?? {});
  if (!n.ok) {
    res.json({ ok: false, errors: n.errors, price: null });
    return;
  }
  const price = pricePersonalisation(product.def, n.values);
  res.json({ ok: true, values: n.values, summary: summarisePersonalisation(product.def, n.values), price });
}
