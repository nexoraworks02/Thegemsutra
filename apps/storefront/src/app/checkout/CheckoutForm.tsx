"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { cloneElement, isValidElement, useEffect, useId, useRef, useState } from "react";
import { formatMoney } from "@jemsutra/design-engine";
import { isPersonalisedLine, isPhotoPersonalisedLine } from "@/app/cart/CartView";
import { TestOnlyTag } from "@/components/shop/TestOnlyTag";
import { useCart } from "@/lib/cart";
import { isClientTestLine } from "@/lib/client-guard";
import { StoreError, store, type StoreCart, type StoreShippingOption } from "@/lib/medusa";

const PROVINCES = [
  "Punjab",
  "Sindh",
  "Khyber Pakhtunkhwa",
  "Balochistan",
  "Islamabad Capital Territory",
  "Gilgit-Baltistan",
  "Azad Jammu & Kashmir",
];

interface Form {
  email: string;
  first_name: string;
  last_name: string;
  phone: string;
  address_1: string;
  address_2: string;
  city: string;
  province: string;
  postal_code: string;
}

const EMPTY: Form = {
  email: "", first_name: "", last_name: "", phone: "", address_1: "", address_2: "", city: "", province: "Punjab", postal_code: "",
};

/** Pakistani mobile numbers: 03XXXXXXXXX or +923XXXXXXXXX */
const PK_PHONE = /^(\+92|0092|0)3\d{9}$/;

/**
 * Isolated TEST storefront only (NEXT_PUBLIC_TEST_STOREFRONT=true in apps/storefront/.env.m2test):
 * synthetic details only. The test backend refuses non-@example.test addresses as well.
 */
// NODE_ENV is a build-time constant: production builds drop the test-only branch entirely (the test
// storefront always runs `next dev`).
const TEST_STOREFRONT = process.env.NODE_ENV !== "production" && process.env.NEXT_PUBLIC_TEST_STOREFRONT === "true";
const SYNTHETIC_EMAIL = /^[^\s@]+@example\.test$/i;

export function CheckoutForm() {
  const router = useRouter();
  const { cart, ready, reset, refresh } = useCart();
  const submitting = useRef(false);
  const [form, setForm] = useState<Form>(EMPTY);
  const [options, setOptions] = useState<StoreShippingOption[]>([]);
  const [optionId, setOptionId] = useState<string>("");
  const [errors, setErrors] = useState<Partial<Record<keyof Form, string>>>({});
  const [placing, setPlacing] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [optionsState, setOptionsState] = useState<"loading" | "ok" | "empty" | "error">("loading");
  const [optionsTry, setOptionsTry] = useState(0);

  useEffect(() => {
    if (!cart) return;
    setOptionsState("loading");
    store<{ shipping_options: StoreShippingOption[] }>(`/store/shipping-options?cart_id=${cart.id}`)
      .then(({ shipping_options }) => {
        const sorted = [...shipping_options].sort((a, b) => a.amount - b.amount);
        setOptions(sorted);
        setOptionId((cur) => cur || sorted[0]?.id || "");
        setOptionsState(sorted.length ? "ok" : "empty");
      })
      .catch(() => {
        setOptions([]);
        setOptionsState("error");
      });
  }, [cart?.id, optionsTry]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!ready) return <div key="bag-loading" className="mt-10 h-64 bg-sand animate-pulse rounded-sm" role="status" aria-busy="true"><span className="sr-only">Loading your bag…</span></div>;
  if (!cart || cart.items.length === 0) {
    return (
      <div key="bag-empty" className="mt-10 min-h-64 flex flex-col items-center justify-center border border-line bg-paper p-10 text-center">
        <p className="text-muted">Your bag is empty.</p>
        <Link href="/#collection" className="btn-primary mt-6 px-7 py-3">Start designing</Link>
      </div>
    );
  }

  const shipping = options.find((o) => o.id === optionId)?.amount ?? 0;
  const itemsTotal = cart.item_total ?? cart.total;
  const set = (k: keyof Form) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => {
    setForm((f) => ({ ...f, [k]: e.target.value }));
    setErrors((er) => ({ ...er, [k]: undefined }));
  };

  const validate = (): boolean => {
    const er: Partial<Record<keyof Form, string>> = {};
    if (!/^\S+@\S+\.\S+$/.test(form.email)) er.email = "Enter a valid email address.";
    else if (TEST_STOREFRONT && !SYNTHETIC_EMAIL.test(form.email.trim())) er.email = "Test checkout: use a synthetic address ending in @example.test.";
    if (!form.first_name.trim()) er.first_name = "Enter your first name.";
    if (!form.last_name.trim()) er.last_name = "Enter your last name.";
    if (!PK_PHONE.test(form.phone.replace(/[\s-]/g, ""))) er.phone = "Enter a mobile number like 03001234567.";
    if (form.address_1.trim().length < 5) er.address_1 = "Enter your full street address.";
    if (!form.city.trim()) er.city = "Enter your city.";
    setErrors(er);
    return Object.keys(er).length === 0;
  };

  const placeOrder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting.current) return; // no duplicate orders from double clicks
    setFailure(null);
    if (!validate()) {
      // Move keyboard / screen-reader focus to the first field that needs attention.
      requestAnimationFrame(() => document.querySelector<HTMLElement>('form [aria-invalid="true"]')?.focus());
      return;
    }
    if (!optionId) {
      setFailure("Please choose a delivery option.");
      return;
    }
    submitting.current = true;
    setPlacing(true);
    try {
      const address = {
        first_name: form.first_name.trim(),
        last_name: form.last_name.trim(),
        phone: form.phone.replace(/[\s-]/g, ""),
        address_1: form.address_1.trim(),
        address_2: form.address_2.trim() || undefined,
        city: form.city.trim(),
        province: form.province,
        postal_code: form.postal_code.trim() || undefined,
        country_code: "pk",
      };
      // 1. Contact + address
      await store(`/store/carts/${cart.id}`, { body: { email: form.email.trim(), shipping_address: address, billing_address: address } });
      // 2. Delivery method
      await store(`/store/carts/${cart.id}/shipping-methods`, { body: { option_id: optionId } });
      // 3. Payment: cash on delivery (Medusa's manual/system provider)
      const { payment_collection } = await store<{ payment_collection: { id: string } }>("/store/payment-collections", { body: { cart_id: cart.id } });
      await store(`/store/payment-collections/${payment_collection.id}/payment-sessions`, { body: { provider_id: "pp_system_default" } });
      // 4. Place the order
      const result = await store<{ type: "order"; order: { id: string } } | { type: "cart"; cart: StoreCart; error?: { message?: string } }>(
        `/store/carts/${cart.id}/complete`,
        { body: {} },
      );
      if (result.type !== "order") {
        throw new Error(result.error?.message ?? "Your order could not be placed. Please try again.");
      }
      reset();
      router.push(`/order/${result.order.id}`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "";
      // Stock can change while the shopper fills in the form: show it plainly and reload the bag.
      if (/inventory|stock|quantity/i.test(msg) || (err instanceof StoreError && err.status === 409)) {
        setFailure("Some items in your bag are no longer available in the quantity you chose. Please review your bag and try again.");
      } else {
        setFailure(msg || "Your order could not be placed. Please try again.");
      }
      await refresh().catch(() => null);
      submitting.current = false;
      setPlacing(false);
    }
  };

  return (
    <form onSubmit={placeOrder} noValidate className="mt-8 grid gap-10 lg:grid-cols-[1fr_360px]">
      <div className="space-y-10">
        {TEST_STOREFRONT && (
          <div role="note" className="border border-ink bg-ink text-white px-4 py-3 text-sm">
            <p className="eyebrow text-blush text-[11px]">Test checkout</p>
            <p className="mt-1">
              Use synthetic details only - never a real person&apos;s name, address, phone or email. Example: test.shopper@example.test,
              03001234567, 1 Test Street, Lahore. Orders here are never fulfilled and emails are only saved locally.
            </p>
          </div>
        )}
        <fieldset>
          <legend className="eyebrow text-brand mb-4">1 · Contact</legend>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Email" error={errors.email} hint={TEST_STOREFRONT ? "Synthetic only: must end in @example.test" : undefined} className="sm:col-span-2">
              <input
                type="email"
                autoComplete={TEST_STOREFRONT ? "off" : "email"}
                placeholder={TEST_STOREFRONT ? "test.shopper@example.test" : undefined}
                value={form.email}
                onChange={set("email")}
                className={input(errors.email)}
              />
            </Field>
            <Field label="Mobile number" error={errors.phone} hint="Our rider will call before delivery." className="sm:col-span-2">
              <input type="tel" autoComplete="tel" inputMode="tel" placeholder="03001234567" value={form.phone} onChange={set("phone")} className={input(errors.phone)} />
            </Field>
          </div>
        </fieldset>

        <fieldset>
          <legend className="eyebrow text-brand mb-4">2 · Delivery address</legend>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="First name" error={errors.first_name}>
              <input autoComplete="given-name" value={form.first_name} onChange={set("first_name")} className={input(errors.first_name)} />
            </Field>
            <Field label="Last name" error={errors.last_name}>
              <input autoComplete="family-name" value={form.last_name} onChange={set("last_name")} className={input(errors.last_name)} />
            </Field>
            <Field label="Street address" error={errors.address_1} className="sm:col-span-2">
              <input autoComplete="address-line1" placeholder="House no., street, area" value={form.address_1} onChange={set("address_1")} className={input(errors.address_1)} />
            </Field>
            <Field label="Apartment, landmark (optional)" className="sm:col-span-2">
              <input autoComplete="address-line2" value={form.address_2} onChange={set("address_2")} className={input()} />
            </Field>
            <Field label="City" error={errors.city}>
              <input autoComplete="address-level2" value={form.city} onChange={set("city")} className={input(errors.city)} />
            </Field>
            <Field label="Province">
              <select value={form.province} onChange={set("province")} className={input()}>
                {PROVINCES.map((p) => <option key={p}>{p}</option>)}
              </select>
            </Field>
            <Field label="Postal code (optional)">
              <input autoComplete="postal-code" inputMode="numeric" value={form.postal_code} onChange={set("postal_code")} className={input()} />
            </Field>
            <Field label="Country">
              <input value="Pakistan" disabled className={input()} />
            </Field>
          </div>
        </fieldset>

        <fieldset>
          <legend className="eyebrow text-brand mb-4">3 · Delivery</legend>
          <div className="space-y-2">
            {optionsState === "loading" && (
              // Same height as two option rows, so the page does not shift when they arrive.
              <div aria-busy="true" aria-label="Loading delivery options" className="space-y-2">
                <div className="h-[68px] rounded-sm bg-sand animate-pulse" />
                <div className="h-[68px] rounded-sm bg-sand animate-pulse" />
              </div>
            )}
            {optionsState === "error" && (
              <div role="alert" className="border border-sale/40 bg-blush-tint p-4 text-sm">
                <p>We couldn&apos;t load the delivery options.</p>
                <button type="button" onClick={() => setOptionsTry((n) => n + 1)} className="mt-2 text-brand underline underline-offset-4 hover:text-ink">
                  Try again
                </button>
              </div>
            )}
            {optionsState === "empty" && <p role="alert" className="text-sm text-sale">Delivery isn&apos;t available for this order yet. Please contact us.</p>}
            {options.map((o) => (
              <label key={o.id} className={`flex items-start gap-3 p-4 cursor-pointer rounded-sm option ${optionId === o.id ? "option-active" : ""}`}>
                <input type="radio" name="shipping" checked={optionId === o.id} onChange={() => setOptionId(o.id)} className="mt-1 accent-[var(--brand)]" />
                <span className="flex-1">
                  <span className="flex justify-between text-sm font-medium"><span>{o.name}</span><span>{o.amount ? formatMoney(o.amount) : "Free"}</span></span>
                  {o.type?.description && <span className="block text-xs text-muted mt-1">{o.type.description}</span>}
                </span>
              </label>
            ))}
            <p className="text-xs text-muted">Each piece is hand-made in 5-7 working days before it ships.</p>
          </div>
        </fieldset>

        <fieldset>
          <legend className="eyebrow text-brand mb-4">4 · Payment</legend>
          <label className="flex items-start gap-3 p-4 rounded-sm option option-active">
            <input type="radio" checked readOnly className="mt-1 accent-[var(--brand)]" />
            <span>
              <span className="block text-sm font-medium">Cash on delivery</span>
              <span className="block text-xs text-muted mt-1">Pay in cash when your order arrives. Card, JazzCash and Easypaisa are coming soon.</span>
            </span>
          </label>
        </fieldset>
      </div>

      <aside className="border border-line bg-paper shadow-soft p-5 h-fit lg:sticky lg:top-32">
        <h2 className="eyebrow text-brand">Your order</h2>
        <ul className="mt-4 space-y-4">
          {cart.items.map((i) => {
            const personalised = isPersonalisedLine(i);
            const detail = isPhotoPersonalisedLine(i)
              ? (i.metadata?.design_summary ?? []).map(([k, v]) => `${k}: ${v}`).join(" · ")
              : personalised
              ? i.metadata?.design_summary?.find(([k]) => k === "Metal")?.[1] ?? i.variant_title
              : i.variant_title && !/^Test option /.test(i.variant_title) ? i.variant_title : null;
            return (
              <li key={i.id} className="flex gap-3">
                {/* eslint-disable-next-line @next/next/no-img-element -- rendered by the image service */}
                <img src={i.metadata?.image_url ?? i.thumbnail ?? ""} alt="" className={`h-14 tile shrink-0 ${personalised ? "w-20 object-cover" : "w-14 object-contain bg-paper"}`} />
                <div className="flex-1 min-w-0 text-sm">
                  <p className="font-serif break-words">{i.product_title ?? i.title}</p>
                  <p className="text-xs text-muted">
                    {detail ? `${detail} · ` : ""}Qty {i.quantity}
                  </p>
                  {(isClientTestLine(i) || isPhotoPersonalisedLine(i)) && <TestOnlyTag className="mt-1" />}
                </div>
                <p className="text-sm whitespace-nowrap">{formatMoney(i.unit_price * i.quantity)}</p>
              </li>
            );
          })}
        </ul>
        <dl className="mt-5 space-y-2 text-sm border-t border-line pt-4">
          <div className="flex justify-between"><dt>Subtotal</dt><dd>{formatMoney(itemsTotal)}</dd></div>
          <div className="flex justify-between"><dt>Delivery</dt><dd>{shipping ? formatMoney(shipping) : "Free"}</dd></div>
          <div className="flex justify-between border-t border-line pt-2 font-medium text-base"><dt>Total</dt><dd>{formatMoney(itemsTotal + shipping)}</dd></div>
        </dl>
        {failure && <p role="alert" className="mt-4 text-sm text-sale">{failure}</p>}
        <button type="submit" disabled={placing}
          className="btn-primary mt-5 w-full py-4 disabled:cursor-wait">
          {placing ? "Placing your order..." : `Place order · ${formatMoney(itemsTotal + shipping)}`}
        </button>
        <p className="mt-3 text-xs text-muted">By placing your order you agree to our terms. 30-day returns · 1-year warranty.</p>
      </aside>
    </form>
  );
}

function input(error?: string) {
  return `field px-3 py-2.5 text-[15px] ${error ? "field-error" : ""}`;
}

function Field({ label, error, hint, className, children }: { label: string; error?: string; hint?: string; className?: string; children: React.ReactNode }) {
  const id = useId();
  const noteId = error || hint ? `${id}-note` : undefined;
  // Tie the message to the field for screen readers and mark invalid fields.
  const control = isValidElement<{ "aria-invalid"?: boolean; "aria-describedby"?: string }>(children)
    ? cloneElement(children, { "aria-invalid": error ? true : undefined, "aria-describedby": noteId })
    : children;
  return (
    <label className={`block ${className ?? ""}`}>
      <span className="block text-xs text-muted mb-1">{label}</span>
      {control}
      {error ? (
        <span id={noteId} className="block mt-1 text-xs text-sale">{error}</span>
      ) : hint ? (
        <span id={noteId} className="block mt-1 text-xs text-muted">{hint}</span>
      ) : null}
    </label>
  );
}
