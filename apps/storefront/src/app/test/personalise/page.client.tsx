import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { formatMoney } from "@jemsutra/design-engine";
import { CLIENT_ROBOTS, ClientShell } from "@/components/shop/ClientShell";
import { personaliseProductPath } from "@/lib/client-guard";
import { listPhotoProducts } from "@/lib/photo-personalise";

export const metadata: Metadata = { title: "Photo personalisation (test)", robots: CLIENT_ROBOTS };

export default function PersonaliseListPage() {
  return (
    <ClientShell banner="personalise">
      <p className="eyebrow text-brand">Photo personalisation · synthetic test fixtures</p>
      <h1 className="mt-2 text-3xl sm:text-4xl">Personalise with your name or initial</h1>
      <p className="mt-2 text-sm text-muted max-w-2xl">
        Test products for the photo-based personalisation flow. The options, letters and prices are made up for testing - they are not
        the options of any real product. Photos are examples only.
      </p>
      <div className="mt-8">
        <Suspense fallback={<div className="grid grid-cols-2 lg:grid-cols-4 gap-6 animate-pulse">{[0, 1].map((i) => <div key={i} className="aspect-square tile" />)}</div>}>
          <List />
        </Suspense>
      </div>
    </ClientShell>
  );
}

async function List() {
  const r = await listPhotoProducts();
  if (r.status === "disabled") notFound();
  if (r.status === "error") return <p role="status" className="tile p-6 max-w-2xl text-sm">The test store backend could not be reached. Start it (npm run m2test -- backend) and reload.</p>;
  if (!r.products.length) return <p role="status" className="tile p-6 max-w-2xl text-sm">No synthetic fixtures yet. Create them with: npm run m2test -- photo-fixtures</p>;
  return (
    <ul className="grid grid-cols-2 lg:grid-cols-4 gap-x-4 gap-y-10 sm:gap-x-6">
      {r.products.map((p) => (
        <li key={p.handle}>
          <Link href={personaliseProductPath(p.handle)} className="group block">
            <div className="relative aspect-square overflow-hidden rounded-sm tile bg-paper">
              {p.thumbnail && (
                // eslint-disable-next-line @next/next/no-img-element -- served by the image service
                <img src={p.thumbnail} alt={`${p.title} - example photo`} loading="lazy" className="h-full w-full object-contain" />
              )}
              <span className="absolute left-2 top-2 bg-ink/85 text-white px-1.5 py-0.5 eyebrow text-[9px]">Example photo</span>
            </div>
            <h2 className="mt-3 font-serif text-base sm:text-lg leading-snug group-hover:text-brand">{p.title}</h2>
            {p.basePrice !== null && <p className="mt-1 text-sm">From {formatMoney(p.basePrice)} <span className="text-xs text-muted">· test price</span></p>}
          </Link>
        </li>
      ))}
    </ul>
  );
}
