"use client";

import Link from "next/link";
import { useRef, useState } from "react";
import { formatMoney } from "@jemsutra/design-engine";
import { useCart } from "@/lib/cart";
import { StoreError, store } from "@/lib/medusa";
import {
  availability,
  cartErrorMessage,
  clampQuantity,
  findVariant,
  initialSelection,
  isPurchasable,
  maxQuantity,
  optionValueState,
  optionValues,
  type ShopProduct,
  type ShopVariant,
} from "@/lib/shop-shared";

/**
 * Variant + quantity + Add to bag for a standard product. Only the variant id and quantity are
 * sent; the backend prices the line and enforces stock. Option pickers appear only when a product
 * really has more than one variant (the neutral single test variant shows no picker).
 */
export function AddToCart({ product }: { product: ShopProduct }) {
  const { cart, addVariant } = useCart();
  const [variants, setVariants] = useState<ShopVariant[]>(product.variants);
  const live: ShopProduct = { ...product, variants };
  const [selected, setSelected] = useState<Record<string, string>>(() => initialSelection(product));
  const [qty, setQty] = useState(1);
  const [busy, setBusy] = useState(false);
  const inFlight = useRef(false);
  const [message, setMessage] = useState<{ kind: "ok" | "error"; text: string } | null>(null);

  const variant = findVariant(live, selected);
  const inBag = variant ? (cart?.items ?? []).filter((i) => i.variant_id === variant.id).reduce((n, i) => n + i.quantity, 0) : 0;
  const max = variant ? maxQuantity(variant) - inBag : 0;
  const status = availability(variant);
  const canAdd = !!variant && isPurchasable(variant) && max > 0;
  const showPicker = variants.length > 1;

  /** Re-read live stock after a refusal (another shopper may have bought the last piece). */
  const refreshStock = async (): Promise<ShopVariant[] | null> => {
    try {
      const { products } = await store<{ products: { variants: { id: string; inventory_quantity?: number | null }[] }[] }>(
        `/store/products?handle=${encodeURIComponent(product.handle)}&fields=*variants,+variants.inventory_quantity`,
      );
      const fresh = products[0]?.variants ?? [];
      const next = variants.map((v) => {
        const f = fresh.find((x) => x.id === v.id);
        return f && v.managed ? { ...v, available: Math.max(0, f.inventory_quantity ?? 0) } : v;
      });
      setVariants(next);
      return next;
    } catch {
      return null;
    }
  };

  const add = async () => {
    if (!variant || inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setMessage(null);
    const quantity = clampQuantity(qty, max);
    try {
      await addVariant(variant.id, quantity);
      setMessage({ kind: "ok", text: `Added ${quantity} to your bag.` });
      setQty(1);
    } catch (e) {
      const next = await refreshStock();
      const left = next?.find((v) => v.id === variant.id);
      const remaining = left ? Math.max(0, maxQuantity(left) - inBag) : undefined;
      const err = e instanceof StoreError ? e : new StoreError(0, "We couldn't reach the store. Please try again.");
      setMessage({ kind: "error", text: cartErrorMessage(err.status, err.message, Number.isFinite(remaining) ? remaining : undefined) });
      if (typeof remaining === "number" && Number.isFinite(remaining)) setQty((q) => clampQuantity(q, remaining));
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  };

  return (
    <div className="mt-8">
      {showPicker &&
        product.optionNames.map((opt) => (
          <fieldset key={opt} className="mb-5">
            <legend className="text-xs text-muted mb-2">{opt}</legend>
            <div className="flex flex-wrap gap-2">
              {optionValues(live, opt).map((val) => {
                const state = optionValueState(live, selected, opt, val);
                const active = selected[opt] === val;
                return (
                  <button
                    key={val}
                    type="button"
                    disabled={state === "none"}
                    aria-pressed={active}
                    onClick={() => (setSelected((s) => ({ ...s, [opt]: val })), setQty(1), setMessage(null))}
                    className={`option px-4 py-2 text-sm ${active ? "option-active" : ""} ${state !== "ok" ? "text-muted line-through decoration-1" : ""} disabled:opacity-40`}
                  >
                    {val}
                    {state === "out" && <span className="sr-only"> (out of stock)</span>}
                  </button>
                );
              })}
            </div>
          </fieldset>
        ))}

      <p className={`text-sm ${status.state === "out" ? "text-sale" : status.state === "low" ? "text-brand" : "text-muted"}`} aria-live="polite">
        <span className={`mr-2 inline-block h-2 w-2 rounded-full align-middle ${status.state === "out" ? "bg-sale" : status.state === "low" ? "bg-brand" : "bg-[#2e7d4f]"}`} aria-hidden />
        {status.label}
        {inBag > 0 && <span className="text-muted"> · {inBag} in your bag</span>}
      </p>

      <div className="mt-4 flex flex-col sm:flex-row gap-3">
        <div className="flex items-stretch border border-line-strong rounded-sm w-fit" role="group" aria-label="Quantity">
          <button type="button" className="px-4 text-lg disabled:opacity-40" onClick={() => setQty((q) => Math.max(1, q - 1))} disabled={!canAdd || qty <= 1} aria-label="Decrease quantity">
            −
          </button>
          <label className="sr-only" htmlFor={`qty-${product.id}`}>Quantity</label>
          <input
            id={`qty-${product.id}`}
            type="number"
            inputMode="numeric"
            min={1}
            max={Number.isFinite(max) ? max : undefined}
            value={qty}
            disabled={!canAdd}
            onChange={(e) => setQty(clampQuantity(Number(e.target.value), max))}
            className="w-14 text-center bg-transparent py-3 [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none disabled:opacity-40"
          />
          <button type="button" className="px-4 text-lg disabled:opacity-40" onClick={() => setQty((q) => clampQuantity(q + 1, max))} disabled={!canAdd || qty >= max} aria-label="Increase quantity">
            +
          </button>
        </div>
        <button type="button" onClick={add} disabled={!canAdd || busy} aria-busy={busy} className="btn-primary flex-1 px-6 py-4 disabled:cursor-not-allowed disabled:opacity-60">
          {busy ? "Adding..." : !variant ? "Choose an option" : status.state === "out" ? "Out of stock" : max <= 0 ? "All available pieces are in your bag" : `Add to bag${variant.price !== null ? ` · ${formatMoney(variant.price * clampQuantity(qty, max), variant.currency)}` : ""}`}
        </button>
      </div>

      {message && (
        <p role={message.kind === "error" ? "alert" : "status"} className={`mt-3 text-sm ${message.kind === "error" ? "text-sale" : "text-ink"}`}>
          {message.text}
          {message.kind === "ok" && (
            <>
              {" "}
              <Link href="/cart" className="text-brand underline underline-offset-4 hover:text-ink">View bag</Link>
            </>
          )}
        </p>
      )}
    </div>
  );
}
