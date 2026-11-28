"use client";

import { useState } from "react";
import type { ShopProduct } from "@/lib/shop-shared";
import { ClientProductCard } from "./ClientProductCard";

/** Category filter + grid for the client test listings (client-side filter over server data). */
export function ClientCollection({ products }: { products: ShopProduct[] }) {
  const categories = [...new Set(products.map((p) => p.category ?? "Jewelry"))].sort();
  const [active, setActive] = useState<string | null>(null);
  const shown = active ? products.filter((p) => (p.category ?? "Jewelry") === active) : products;
  const chip = (label: string, value: string | null, count: number) => (
    <button
      key={label}
      type="button"
      onClick={() => setActive(value)}
      aria-pressed={active === value}
      className={`option px-3.5 py-1.5 text-[13px] ${active === value ? "option-active" : ""}`}
    >
      {label} <span className="text-muted">({count})</span>
    </button>
  );
  return (
    <>
      {categories.length > 1 && (
        <div className="flex flex-wrap gap-2" role="group" aria-label="Filter by category">
          {chip("All", null, products.length)}
          {categories.map((c) => chip(c, c, products.filter((p) => (p.category ?? "Jewelry") === c).length))}
        </div>
      )}
      <p className="mt-4 text-xs text-muted" aria-live="polite">
        {shown.length} {shown.length === 1 ? "piece" : "pieces"}
      </p>
      <ul className="mt-4 grid grid-cols-2 lg:grid-cols-4 gap-x-4 gap-y-10 sm:gap-x-6">
        {shown.map((p) => (
          <li key={p.id}>
            <ClientProductCard product={p} />
          </li>
        ))}
      </ul>
    </>
  );
}
