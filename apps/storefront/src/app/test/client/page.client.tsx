import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { ClientCollection } from "@/components/shop/ClientCollection";
import { CLIENT_ROBOTS, ClientShell } from "@/components/shop/ClientShell";
import { getClientCatalog } from "@/lib/client-catalog";

export const metadata: Metadata = { title: "Client collection (test)", robots: CLIENT_ROBOTS };

export default function ClientCollectionPage() {
  return (
    <ClientShell>
      <p className="eyebrow text-brand">Client collection · test listings</p>
      <h1 className="mt-2 text-3xl sm:text-4xl">The first pieces</h1>
      <p className="mt-2 text-sm text-muted max-w-2xl">
        Real photographs of the first reviewed pieces. Names are working titles; metal, stones, sizes and prices are not
        confirmed yet and are not shown. Prices and stock here are synthetic values for testing the bag and checkout.
      </p>
      <div className="mt-8">
        <Suspense fallback={<CollectionSkeleton />}>
          <Listing />
        </Suspense>
      </div>
    </ClientShell>
  );
}

async function Listing() {
  const r = await getClientCatalog();
  if (r.status === "disabled") notFound();
  if (r.status === "error") return <StateBox title="The test store is not reachable" text={`${r.message} Start the isolated test backend (npm run m2test -- backend) and reload.`} />;
  if (!r.products.length) return <StateBox title="No client test listings yet" text="Import them into the isolated test database with: npm run m2test -- client apply" />;
  return <ClientCollection products={r.products} />;
}

function StateBox({ title, text }: { title: string; text: string }) {
  return (
    <div role="status" className="tile p-6 max-w-2xl">
      <h2 className="text-2xl">{title}</h2>
      <p className="mt-2 text-sm text-muted">{text}</p>
    </div>
  );
}

function CollectionSkeleton() {
  return (
    <div aria-hidden className="animate-pulse">
      <div className="flex gap-2">
        {Array.from({ length: 3 }, (_, i) => (
          <div key={i} className="h-8 w-24 bg-sand" />
        ))}
      </div>
      <div className="mt-8 grid grid-cols-2 lg:grid-cols-4 gap-6">
        {Array.from({ length: 8 }, (_, i) => (
          <div key={i}>
            <div className="aspect-square tile" />
            <div className="mt-3 h-3 w-16 bg-sand" />
            <div className="mt-2 h-4 w-40 bg-sand" />
          </div>
        ))}
      </div>
    </div>
  );
}
