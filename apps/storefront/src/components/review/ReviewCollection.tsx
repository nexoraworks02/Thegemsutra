"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { ReviewCard, type ReviewCardData } from "./ReviewParts";

const norm = (t: string) => t.toLowerCase().normalize("NFKD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9 ]+/g, " ").trim();
const matches = (p: ReviewCardData, q: string) => {
  const words = norm(q).split(/\s+/).filter(Boolean);
  const hay = norm(`${p.title} ${p.category}`);
  return words.every((w) => hay.includes(w) || (w.endsWith("s") && hay.includes(w.slice(0, -1))));
};

/** Category tabs + search over the review snapshot; state in the URL (?category=&q=). */
export function ReviewCollection({ products }: { products: ReviewCardData[] }) {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const category = (params.get("category") ?? "").toLowerCase() || null;
  const [q, setQ] = useState(params.get("q") ?? "");
  const cats = useMemo(() => {
    const m = new Map<string, number>();
    for (const p of products) m.set(p.category, (m.get(p.category) ?? 0) + 1);
    return [...m.entries()].map(([label, count]) => ({ key: label.toLowerCase(), label, count })).sort((a, b) => a.label.localeCompare(b.label));
  }, [products]);
  const shown = products.filter((p) => (!category || p.category.toLowerCase() === category) && matches(p, q));
  const go = (next: { category?: string | null; q?: string }) => {
    const cur = new URLSearchParams(window.location.search);
    const p = new URLSearchParams();
    const c = next.category !== undefined ? next.category : cur.get("category");
    const s = next.q !== undefined ? next.q : cur.get("q") ?? "";
    if (c) p.set("category", c);
    if (s.trim()) p.set("q", s.trim());
    router.replace(`${pathname}${p.toString() ? `?${p}` : ""}`, { scroll: false });
  };
  useEffect(() => {
    const t = setTimeout(() => {
      if (q !== (new URLSearchParams(window.location.search).get("q") ?? "")) go({ q });
    }, 300);
    return () => clearTimeout(t);
  }, [q]); // eslint-disable-line react-hooks/exhaustive-deps

  const tab = (label: string, key: string | null, count: number) => (
    <li key={label}>
      <button type="button" onClick={() => go({ category: key })} aria-pressed={category === key} className={`option whitespace-nowrap px-3.5 py-1.5 text-[13px] ${category === key ? "option-active" : ""}`}>
        {label} <span className="text-muted">({count})</span>
      </button>
    </li>
  );
  return (
    <>
      <ul className="flex flex-wrap gap-2" aria-label="Categories">
        {tab("All", null, products.length)}
        {cats.map((c) => tab(c.label, c.key, c.count))}
      </ul>
      <label className="mt-5 block max-w-xl">
        <span className="block text-xs text-muted mb-1">Search</span>
        <input type="search" value={q} onChange={(e) => setQ(e.target.value.slice(0, 80))} placeholder="Try butterfly, ring, pearl..." className="field px-3 py-2.5 text-[15px]" aria-controls="review-results" />
      </label>
      <p className="mt-4 text-xs text-muted" aria-live="polite">
        {shown.length} {shown.length === 1 ? "piece" : "pieces"}
      </p>
      {shown.length === 0 ? (
        <div role="status" className="mt-6 tile p-8 text-center">
          <p className="font-serif text-xl">No pieces match</p>
          <p className="mt-2 text-sm text-muted">Try a different word or category.</p>
        </div>
      ) : (
        <ul id="review-results" className="mt-4 grid grid-cols-2 lg:grid-cols-4 gap-x-4 gap-y-10 sm:gap-x-6">
          {shown.map((p) => (
            <li key={p.handle}>
              <ReviewCard p={p} />
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
