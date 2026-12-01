"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { SORTS, applyBrowse, browseQuery, categoryCounts, parseBrowse, type BrowseState, type SortKey } from "@/lib/shop-browse";
import type { ShopProduct } from "@/lib/shop-shared";
import { ClientProductCard } from "./ClientProductCard";

/**
 * Category tabs, search, sort and an in-stock filter over the server data. State is kept in the
 * URL (?category=&q=&sort=&stock=in) so a view can be shared, bookmarked and restored with Back.
 */
export function ClientCollection({ products }: { products: ShopProduct[] }) {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const state = parseBrowse(new URLSearchParams(params.toString()));
  const [q, setQ] = useState(state.q);
  const categories = useMemo(() => categoryCounts(products), [products]);
  const shown = useMemo(() => applyBrowse(products, { ...state, q }), [products, state.category, state.sort, state.inStock, q]); // eslint-disable-line react-hooks/exhaustive-deps

  // Always build the next URL from the CURRENT address (not a render-time snapshot), so a delayed
  // search update can never overwrite a category / sort / stock change made in the meantime.
  const current = () => parseBrowse(new URLSearchParams(window.location.search));
  const go = (next: Partial<BrowseState>) => router.replace(`${pathname}${browseQuery({ ...current(), ...next })}`, { scroll: false });

  // Keep the search box and the URL in step (debounced), without a history entry per keystroke.
  useEffect(() => {
    const t = setTimeout(() => {
      if (q !== current().q) go({ q });
    }, 300);
    return () => clearTimeout(t);
  }, [q]); // eslint-disable-line react-hooks/exhaustive-deps

  const filtered = !!(state.category || q.trim() || state.inStock);
  const tab = (label: string, key: string | null, count: number) => {
    const active = state.category === key;
    return (
      <li key={label}>
        <button type="button" onClick={() => go({ category: key })} aria-pressed={active} className={`option whitespace-nowrap px-3.5 py-1.5 text-[13px] ${active ? "option-active" : ""}`}>
          {label} <span className="text-muted">({count})</span>
        </button>
      </li>
    );
  };

  return (
    <>
      <ul className="flex flex-wrap gap-2" aria-label="Categories">
        {tab("All", null, products.length)}
        {categories.map((c) => tab(c.label, c.key, c.count))}
      </ul>

      <div className="mt-5 grid gap-3 sm:grid-cols-[1fr_auto_auto] sm:items-end">
        <label className="block">
          <span className="block text-xs text-muted mb-1">Search</span>
          <input
            type="search"
            value={q}
            onChange={(e) => setQ(e.target.value.slice(0, 80))}
            placeholder="Try butterfly, ring, pearl..."
            className="field px-3 py-2.5 text-[15px]"
            aria-controls="client-results"
          />
        </label>
        <label className="block">
          <span className="block text-xs text-muted mb-1">Sort by</span>
          <select value={state.sort} onChange={(e) => go({ sort: e.target.value as SortKey })} className="field px-3 py-2.5 text-[15px] sm:w-56">
            {Object.entries(SORTS).map(([k, label]) => (
              <option key={k} value={k}>{label}</option>
            ))}
          </select>
        </label>
        <label className="flex items-center gap-2 text-sm py-2.5 cursor-pointer">
          <input type="checkbox" checked={state.inStock} onChange={(e) => go({ inStock: e.target.checked })} className="h-4 w-4 accent-[var(--brand)]" />
          In stock only
        </label>
      </div>

      <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted" aria-live="polite">
        <span>
          {shown.length} {shown.length === 1 ? "piece" : "pieces"}
          {filtered ? ` of ${products.length}` : ""}
        </span>
        {filtered && (
          <button type="button" onClick={() => (setQ(""), go({ category: null, q: "", inStock: false }))} className="text-brand underline underline-offset-4 hover:text-ink">
            Clear filters
          </button>
        )}
      </div>

      {shown.length === 0 ? (
        <div role="status" className="mt-8 tile p-8 text-center">
          <p className="font-serif text-xl">No pieces match</p>
          <p className="mt-2 text-sm text-muted">Try a different word or category, or clear the filters.</p>
        </div>
      ) : (
        <ul id="client-results" className="mt-4 grid grid-cols-2 lg:grid-cols-4 gap-x-4 gap-y-10 sm:gap-x-6">
          {shown.map((p) => (
            <li key={p.id}>
              <ClientProductCard product={p} />
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
