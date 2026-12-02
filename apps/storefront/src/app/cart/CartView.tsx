"use client";

import Link from "next/link";
import { useRef, useState } from "react";
import { formatMoney } from "@jemsutra/design-engine";
import { TestOnlyTag } from "@/components/shop/TestOnlyTag";
import { useCart } from "@/lib/cart";
import { CLIENT_HANDLE_RE, clientProductPath, isClientTestLine } from "@/lib/client-guard";
import { StoreError, store, type StoreLineItem } from "@/lib/medusa";
import { cartErrorMessage } from "@/lib/shop-shared";

/** Personalised lines carry server-written design metadata (designer or photo personalisation); everything else is standard. */
export const isPersonalisedLine = (line: StoreLineItem) => !!line.metadata?.style_code || !!line.metadata?.photo_personalisation;
/** Photo-personalised: the image is an example photo, not a preview of the customer's piece. */
export const isPhotoPersonalisedLine = (line: StoreLineItem) => !!line.metadata?.photo_personalisation;

export function CartView() {
  const { cart, ready, removeLine, updateQuantity } = useCart();
  const [busy, setBusy] = useState<string | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const inFlight = useRef(false);

  if (!ready) {
    return <div key="bag-loading" className="mt-10 h-64 bg-sand animate-pulse rounded-sm" role="status" aria-busy="true"><span className="sr-only">Loading your bag…</span></div>;
  }

  if (!cart || cart.items.length === 0) {
    return (
      <div key="bag-empty" className="mt-10 min-h-64 flex flex-col items-center justify-center border border-line bg-paper p-10 text-center">
        <p className="text-muted">Your bag is empty.</p>
        <Link href="/#collection" className="btn-primary mt-6 px-7 py-3">
          Start designing
        </Link>
      </div>
    );
  }

  const remove = async (id: string) => {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(id);
    setErrors((e) => ({ ...e, [id]: "" }));
    try {
      await removeLine(id);
    } catch {
      setErrors((e) => ({ ...e, [id]: "We couldn't remove this item. Please try again." }));
    } finally {
      inFlight.current = false;
      setBusy(null);
    }
  };

  const changeQuantity = async (line: StoreLineItem, quantity: number) => {
    if (inFlight.current || quantity < 1 || quantity === line.quantity) return;
    inFlight.current = true;
    setBusy(line.id);
    setErrors((e) => ({ ...e, [line.id]: "" }));
    try {
      await updateQuantity(line.id, quantity);
    } catch (err) {
      const e = err instanceof StoreError ? err : new StoreError(0, "We couldn't reach the store. Please try again.");
      const available = await liveStock(line);
      setErrors((x) => ({ ...x, [line.id]: cartErrorMessage(e.status, e.message, available) }));
    } finally {
      inFlight.current = false;
      setBusy(null);
    }
  };

  const count = cart.items.reduce((n, i) => n + i.quantity, 0);

  return (
    <div className="mt-8 grid gap-8 lg:grid-cols-[1fr_320px]">
      <ul className="space-y-6">
        {cart.items.map((line) => (
          <CartLine
            key={line.id}
            line={line}
            busy={busy === line.id}
            disabled={busy !== null}
            error={errors[line.id]}
            onRemove={() => remove(line.id)}
            onQuantity={isPersonalisedLine(line) ? undefined : (q) => changeQuantity(line, q)}
          />
        ))}
      </ul>

      <aside className="border border-line bg-paper shadow-soft p-5 h-fit lg:sticky lg:top-32">
        <h2 className="eyebrow text-brand">Order summary</h2>
        <dl className="mt-4 space-y-2 text-sm">
          <div className="flex justify-between"><dt>Subtotal ({count} {count === 1 ? "item" : "items"})</dt><dd>{formatMoney(cart.item_total ?? cart.total)}</dd></div>
          <div className="flex justify-between"><dt>Delivery</dt><dd>Free (express available)</dd></div>
          <div className="flex justify-between border-t border-line pt-2 font-medium"><dt>Total</dt><dd>{formatMoney(cart.item_total ?? cart.total)}</dd></div>
        </dl>
        <Link href="/checkout" className="btn-primary mt-5 block w-full py-3.5">
          Checkout
        </Link>
        <p className="mt-3 text-xs text-muted">Cash on delivery · Free delivery across Pakistan</p>
      </aside>
    </div>
  );
}

export function CartLine({
  line,
  busy,
  disabled,
  error,
  onRemove,
  onQuantity,
}: {
  line: StoreLineItem;
  busy?: boolean;
  disabled?: boolean;
  error?: string;
  onRemove?: () => void;
  onQuantity?: (quantity: number) => void;
}) {
  const meta = line.metadata ?? {};
  const personalised = isPersonalisedLine(line);
  const modifyHref = meta.product_path ? withParam(meta.product_path, "line", line.id) : null;
  const testLine = isClientTestLine(line);
  const productHref = testLine && line.product_handle && CLIENT_HANDLE_RE.test(line.product_handle) ? clientProductPath(line.product_handle) : null;
  const name = line.product_title ?? line.title;

  return (
    <li className="grid grid-cols-[96px_1fr] sm:grid-cols-[180px_1fr] gap-4 sm:gap-5 border border-line bg-paper p-4">
      {/* eslint-disable-next-line @next/next/no-img-element -- rendered by the image service */}
      <img
        src={meta.image_url ?? line.thumbnail ?? ""}
        alt={name}
        className={`w-full tile ${personalised ? "aspect-[4/3] object-cover" : "aspect-square object-contain bg-paper"}`}
      />
      <div className="min-w-0">
        <div className="flex justify-between gap-3">
          <h2 className="font-serif text-base sm:text-lg leading-snug break-words">
            {productHref ? <Link href={productHref} className="hover:text-brand">{name}</Link> : name}
          </h2>
          <p className="font-medium whitespace-nowrap">{formatMoney(line.unit_price * line.quantity)}</p>
        </div>
        {(testLine || isPhotoPersonalisedLine(line)) && <TestOnlyTag className="mt-1" />}
        {isPhotoPersonalisedLine(line) && <p className="mt-1 text-xs text-muted">Photo shows an example - your piece is made with exactly the details below.</p>}
        {!personalised && (
          <p className="mt-1 text-xs text-muted">
            {line.variant_title && !/^Test option /.test(line.variant_title) ? `${line.variant_title} · ` : ""}
            {formatMoney(line.unit_price)} each{!onQuantity && line.quantity > 1 ? ` · Qty ${line.quantity}` : ""}
          </p>
        )}
        {meta.design_summary && (
          <dl className="mt-3 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-xs">
            {meta.design_summary.map(([k, v]) => (
              <div key={k} className="contents">
                <dt className="text-muted">{k}</dt>
                <dd>{v}</dd>
              </div>
            ))}
          </dl>
        )}
        {onRemove && (
          <div className="mt-4 flex flex-wrap items-center gap-x-5 gap-y-3 text-sm">
            {onQuantity && (
              <div className="flex items-stretch border border-line-strong rounded-sm" role="group" aria-label={`Quantity for ${name}`}>
                <button type="button" onClick={() => onQuantity(line.quantity - 1)} disabled={disabled || line.quantity <= 1} className="px-3 py-1.5 disabled:opacity-40" aria-label="Decrease quantity">−</button>
                <span className="min-w-8 px-1 py-1.5 text-center tabular-nums" aria-live="polite">{line.quantity}</span>
                <button type="button" onClick={() => onQuantity(line.quantity + 1)} disabled={disabled} className="px-3 py-1.5 disabled:opacity-40" aria-label="Increase quantity">+</button>
              </div>
            )}
            {personalised && <span className="text-xs text-muted">Made to order · qty 1</span>}
            {modifyHref && <Link href={modifyHref} className="text-brand underline underline-offset-4 hover:text-ink">Modify item</Link>}
            <button type="button" onClick={onRemove} disabled={disabled} className="text-muted underline underline-offset-4 hover:text-sale disabled:opacity-50">
              {busy ? "Updating..." : "Remove"}
            </button>
          </div>
        )}
        {error && <p role="alert" className="mt-2 text-sm text-sale">{error}</p>}
      </div>
    </li>
  );
}

/** Current available stock for a standard line's variant (for a helpful error), or undefined. */
async function liveStock(line: StoreLineItem): Promise<number | undefined> {
  if (!line.product_handle || !line.variant_id) return undefined;
  try {
    const { products } = await store<{ products: { variants: { id: string; inventory_quantity?: number | null }[] }[] }>(
      `/store/products?handle=${encodeURIComponent(line.product_handle)}&fields=*variants,+variants.inventory_quantity`,
    );
    const v = products[0]?.variants.find((x) => x.id === line.variant_id);
    return typeof v?.inventory_quantity === "number" ? Math.max(0, v.inventory_quantity) : undefined;
  } catch {
    return undefined;
  }
}

function withParam(href: string, key: string, value: string) {
  return `${href}${href.includes("?") ? "&" : "?"}${key}=${encodeURIComponent(value)}`;
}
