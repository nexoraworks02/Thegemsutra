"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { formatMoney, normalisePersonalisation, type PersonalisationField, type PhotoPersonalisationDef } from "@jemsutra/design-engine";
import { useCart } from "@/lib/cart";
import { StoreError, store } from "@/lib/medusa";
import type { PublicPhotoDef } from "@/lib/photo-personalise";

type ServerPrice = { ok: true; price: { lines: { label: string; amount: number }[]; total: number }; summary: [string, string][] } | { ok: false; errors: Record<string, string> };

const SCRIPT_HINT: Record<string, string> = {
  latin: "English letters",
  arabic: "Urdu / Arabic letters",
  "latin-or-arabic": "English or Urdu / Arabic letters",
};

/**
 * Photo-based personalisation form. Instant checks use the same shared rules as the server
 * (design-engine), but the SERVER decides: it re-validates, prices and writes the cart line.
 * The product photo is an example only - nothing here renders a preview of the customer's text.
 */
export function PhotoPersonaliser({ handle, title, definition }: { handle: string; title: string; definition: PublicPhotoDef }) {
  const def = definition as PhotoPersonalisationDef; // public view: no evidence needed for checks
  const { cart, addPhotoPersonalised } = useCart();
  const params = useSearchParams();
  const editLineId = params.get("line");
  const editLine = editLineId ? cart?.items.find((i) => i.id === editLineId && i.metadata?.photo_personalisation) : undefined;
  const [values, setValues] = useState<Record<string, string>>({});
  const [touched, setTouched] = useState<Record<string, boolean>>({});
  const [server, setServer] = useState<ServerPrice | null>(null);
  const [pricing, setPricing] = useState(false);
  const [busy, setBusy] = useState(false);
  const inFlight = useRef(false);
  const [message, setMessage] = useState<{ kind: "ok" | "error"; text: string } | null>(null);
  const prefilled = useRef(false);

  // "Modify item": start from the exact values stored on the cart line.
  useEffect(() => {
    if (prefilled.current || !editLine?.metadata?.photo_personalisation) return;
    prefilled.current = true;
    setValues({ ...editLine.metadata.photo_personalisation.values });
  }, [editLine]);

  const filled = useMemo(() => Object.fromEntries(Object.entries(values).filter(([, v]) => v !== "")), [values]);
  const local = useMemo(() => normalisePersonalisation(def, filled), [def, filled]);
  const errorFor = (f: PersonalisationField) => (touched[f.key] ? local.errors[f.key] : undefined);

  // Server price for valid choices (debounced). The cart route recalculates independently.
  useEffect(() => {
    if (!local.ok) {
      setServer(null);
      return;
    }
    setPricing(true);
    const t = setTimeout(async () => {
      try {
        setServer(await store<ServerPrice>(`/store/photo-personalisation/${encodeURIComponent(handle)}/price`, { body: { values: filled } }));
      } catch {
        setServer(null);
      } finally {
        setPricing(false);
      }
    }, 250);
    return () => clearTimeout(t);
  }, [local.ok, JSON.stringify(filled), handle]); // eslint-disable-line react-hooks/exhaustive-deps

  const set = (key: string, v: string) => {
    setValues((s) => ({ ...s, [key]: v }));
    setMessage(null);
  };
  const touch = (key: string) => setTouched((t) => ({ ...t, [key]: true }));

  const submit = async () => {
    setTouched(Object.fromEntries(def.fields.map((f) => [f.key, true])));
    if (!local.ok || inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setMessage(null);
    try {
      await addPhotoPersonalised(handle, filled, editLine?.id);
      setMessage({ kind: "ok", text: editLine ? "Your bag item was updated." : "Added to your bag." });
    } catch (e) {
      setMessage({ kind: "error", text: e instanceof StoreError && e.status === 400 ? e.message : "We couldn't add this item. Please try again." });
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  };

  const total = server?.ok ? server.price.total : null;

  return (
    <form
      className="mt-8 space-y-6"
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
      aria-label={`Personalise ${title}`}
    >
      {editLine && <p className="text-sm text-brand">Editing an item in your bag.</p>}
      {def.fields.map((f) => {
        const err = errorFor(f);
        const id = `pf-${f.key}`;
        const label = (
          <span className="block text-sm font-medium">
            {f.label}
            {!f.required && <span className="text-muted font-normal"> (optional)</span>}
            {f.price ? <span className="text-muted font-normal"> · +{formatMoney(f.price)}</span> : null}
          </span>
        );
        if (f.kind === "text" || f.kind === "engraving" || f.kind === "initials") {
          const max = f.kind === "initials" ? f.count : f.maxLength;
          const len = Array.from(values[f.key] ?? "").length;
          const hint =
            f.kind === "initials" ? `${f.count} letters from: ${f.letters.join(" ")}` : `${SCRIPT_HINT[f.script]}${f.kind === "engraving" || f.allowDigits ? " and numbers" : ""}${f.kind === "text" && f.minLength ? ` · at least ${f.minLength}` : ""} · up to ${max}`;
          return (
            <div key={f.key}>
              <label htmlFor={id}>{label}</label>
              <div className="mt-1.5 flex items-center gap-2">
                <input
                  id={id}
                  dir="auto"
                  autoComplete="off"
                  spellCheck={false}
                  value={values[f.key] ?? ""}
                  maxLength={max * 4}
                  onChange={(e) => set(f.key, e.target.value)}
                  onBlur={() => touch(f.key)}
                  aria-invalid={!!err || undefined}
                  aria-describedby={`${id}-hint${err ? ` ${id}-err` : ""}`}
                  className={`field px-3 py-2.5 text-[17px] ${err ? "field-error" : ""}`}
                />
                <span className={`text-xs tabular-nums ${len > max ? "text-sale" : "text-muted"}`} aria-hidden>
                  {len}/{max}
                </span>
              </div>
              <p id={`${id}-hint`} className="mt-1 text-xs text-muted">{hint}</p>
              {err && <p id={`${id}-err`} role="alert" className="mt-1 text-sm text-sale">{err}</p>}
            </div>
          );
        }
        if (f.kind === "letter") {
          return (
            <fieldset key={f.key}>
              <legend>{label}</legend>
              <div className="mt-2 flex flex-wrap gap-2">
                {f.letters.map((l) => {
                  const active = values[f.key] === l;
                  return (
                    <button
                      key={l}
                      type="button"
                      aria-pressed={active}
                      aria-label={`${f.label} ${l}`}
                      onClick={() => (set(f.key, l), touch(f.key))}
                      className={`option h-12 w-12 text-xl font-serif ${active ? "option-active" : ""}`}
                    >
                      <span dir="auto">{l}</span>
                    </button>
                  );
                })}
              </div>
              {err && <p role="alert" className="mt-1 text-sm text-sale">{err}</p>}
            </fieldset>
          );
        }
        // choice
        return (
          <fieldset key={f.key}>
            <legend>{label}</legend>
            <div className="mt-2 flex flex-wrap gap-2">
              {f.options.map((o) => (
                <label key={o.code} className={`option cursor-pointer px-4 py-2 text-sm ${values[f.key] === o.code ? "option-active" : ""}`}>
                  <input type="radio" name={id} className="sr-only" checked={values[f.key] === o.code} onChange={() => (set(f.key, o.code), touch(f.key))} />
                  {o.name}
                  {o.price ? <span className="text-muted"> · +{formatMoney(o.price)}</span> : null}
                </label>
              ))}
            </div>
            {err && <p role="alert" className="mt-1 text-sm text-sale">{err}</p>}
          </fieldset>
        );
      })}

      <div className="border-t border-line pt-5" aria-live="polite">
        {server?.ok ? (
          <dl className="space-y-1 text-sm">
            {server.price.lines.map((l) => (
              <div key={l.label} className="flex justify-between">
                <dt className="text-muted">{l.label}</dt>
                <dd>{formatMoney(l.amount)}</dd>
              </div>
            ))}
            <div className="flex justify-between border-t border-line pt-2 text-base font-medium">
              <dt>Price (calculated by the store)</dt>
              <dd>{formatMoney(server.price.total)}</dd>
            </div>
          </dl>
        ) : (
          <p className="text-sm text-muted">{pricing ? "Checking your choices..." : `From ${formatMoney(def.basePrice)} - complete the required choices to see the price.`}</p>
        )}
        <p className="mt-1 text-xs text-muted">Synthetic test price.</p>
      </div>

      <button type="submit" disabled={busy || !local.ok || total === null} aria-busy={busy} className="btn-primary w-full px-6 py-4 disabled:cursor-not-allowed disabled:opacity-60">
        {busy ? "Adding..." : editLine ? "Update bag item" : `Add to bag${total !== null ? ` · ${formatMoney(total)}` : ""}`}
      </button>
      {message && (
        <p role={message.kind === "error" ? "alert" : "status"} className={`text-sm ${message.kind === "error" ? "text-sale" : ""}`}>
          {message.text}{" "}
          {message.kind === "ok" && <Link href="/cart" className="text-brand underline underline-offset-4 hover:text-ink">View bag</Link>}
        </p>
      )}
    </form>
  );
}
