import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { publicPersonalisationDef } from "@jemsutra/design-engine";
import { loadPhotoProductByHandle } from "../../../../lib/photo-personalisation";

/**
 * GET /store/photo-personalisation/:handle
 * Product + public personalisation definition for a photo-personalised product. 404 unless the
 * product is an eligible synthetic test fixture with a valid, confirmed definition.
 */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const product = await loadPhotoProductByHandle(req.scope, req.params.handle);
  if (!product) {
    res.status(404).json({ message: "Unknown personalised product." });
    return;
  }
  res.json({
    product: { id: product.id, handle: product.handle, title: product.title, thumbnail: product.thumbnail, images: product.images },
    definition: publicPersonalisationDef(product.def),
    preview: "photo-sample",
  });
}
