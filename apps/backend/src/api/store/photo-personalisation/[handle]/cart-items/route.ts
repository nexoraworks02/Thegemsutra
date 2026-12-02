import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
import { addToCartWorkflow, deleteLineItemsWorkflow } from "@medusajs/medusa/core-flows";
import { classifyVariants, lineIsPersonalised, newLineRef } from "../../../../../lib/cart-security";
import { buildPhotoLineMetadata, loadPhotoProductByHandle } from "../../../../../lib/photo-personalisation";

type Body = { cart_id?: string; values?: unknown; replace_line_id?: string };

/**
 * POST /store/photo-personalisation/:handle/cart-items  { cart_id, values, replace_line_id? }
 *
 * The ONLY way a photo-personalised product enters a cart. The browser sends raw values; the
 * server validates them against the product's confirmed definition, calculates the price and
 * writes the trusted line metadata (quantity 1). The addToCart hook verifies the line again and
 * checkout rebuilds it from the current definition (src/lib/photo-personalisation.ts).
 */
export async function POST(req: MedusaRequest<Body>, res: MedusaResponse) {
  const product = await loadPhotoProductByHandle(req.scope, req.params.handle);
  if (!product) {
    res.status(404).json({ message: "Unknown personalised product." });
    return;
  }
  const { cart_id, replace_line_id } = req.body ?? {};
  if (!cart_id || typeof cart_id !== "string") {
    res.status(400).json({ message: "cart_id is required" });
    return;
  }
  const built = buildPhotoLineMetadata(product, req.body?.values ?? {});
  if (!built.ok) {
    res.status(400).json({ message: Object.values(built.errors).join(" "), errors: built.errors });
    return;
  }

  const query = req.scope.resolve(ContainerRegistrationKeys.QUERY);
  const { data } = await query.graph({ entity: "cart", fields: ["id", "completed_at", "items.id", "items.variant_id", "items.metadata"], filters: { id: cart_id } });
  const cart = data[0] as { id: string; completed_at?: string | null; items?: { id: string; variant_id?: string | null; metadata?: unknown }[] } | undefined;
  if (!cart || cart.completed_at) {
    res.status(404).json({ message: "Cart not found." });
    return;
  }
  // "Modify item": only a personalised line of THIS cart may be replaced (checked before any change).
  if (replace_line_id !== undefined) {
    const line = cart.items?.find((i) => i.id === replace_line_id);
    if (!line) {
      res.status(404).json({ message: "The item to replace is not in this cart." });
      return;
    }
    if (!lineIsPersonalised(line, await classifyVariants(req.scope, [line.variant_id ?? ""]))) {
      res.status(400).json({ message: "Only personalised items can be modified here." });
      return;
    }
  }

  if (replace_line_id) await deleteLineItemsWorkflow(req.scope).run({ input: { cart_id, ids: [replace_line_id] } });
  await addToCartWorkflow(req.scope).run({
    input: { cart_id, items: [{ variant_id: product.variantId, quantity: 1, unit_price: built.unitPrice, metadata: { ...built.metadata, line_ref: newLineRef() } }] },
  });
  const { data: carts } = await query.graph({ entity: "cart", fields: ["id", "total", "subtotal", "currency_code", "items.*"], filters: { id: cart_id } });
  res.json({ cart: carts[0] });
}
