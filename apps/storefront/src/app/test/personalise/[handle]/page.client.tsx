import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { CLIENT_ROBOTS, ClientShell } from "@/components/shop/ClientShell";
import { ImageGallery } from "@/components/shop/ImageGallery";
import { PhotoPersonaliser } from "@/components/shop/PhotoPersonaliser";
import { PERSONALISE_BASE, PHOTO_HANDLE_RE } from "@/lib/client-guard";
import { getPhotoProduct } from "@/lib/photo-personalise";

export const metadata: Metadata = { title: "Personalise (test)", robots: CLIENT_ROBOTS };

export default function PersonalisePage(props: { params: Promise<{ handle: string }> }) {
  return (
    <ClientShell banner="personalise">
      <Suspense fallback={<div aria-hidden className="grid gap-10 lg:grid-cols-2 animate-pulse"><div className="aspect-square tile" /><div className="h-64 bg-sand" /></div>}>
        <Product params={props.params} />
      </Suspense>
    </ClientShell>
  );
}

async function Product({ params }: { params: Promise<{ handle: string }> }) {
  const { handle } = await params;
  if (!PHOTO_HANDLE_RE.test(handle)) notFound();
  const r = await getPhotoProduct(handle);
  if (r.status === "disabled" || r.status === "missing") notFound();
  if (r.status === "error") return <p role="status" className="tile p-6 max-w-2xl text-sm">The test store backend could not be reached. Start it and reload.</p>;
  const { product, definition } = r;
  const photos = product.images.length ? product.images : product.thumbnail ? [product.thumbnail] : [];

  return (
    <>
      <nav aria-label="Breadcrumb" className="text-xs text-muted">
        <Link href={PERSONALISE_BASE} className="hover:text-brand">Photo personalisation</Link>
        <span aria-hidden> / </span>
        <span className="text-ink">{product.title}</span>
      </nav>
      <div className="mt-6 grid gap-8 lg:gap-12 lg:grid-cols-2">
        <div>
          <ImageGallery title={product.title} images={photos.map((u, i) => ({ key: u, src: u, large: u, thumb: u, alt: `${product.title} - example photo ${i + 1}` }))} />
          <div role="note" className="mt-3 border border-line bg-blush-tint px-3 py-2 text-xs leading-relaxed">
            <b>Example photo.</b> It shows the style of the piece, not your personalised version. We do not render a live preview for this
            product: your piece is made by hand with exactly the text you enter, checked letter by letter.
          </div>
        </div>
        <div className="min-w-0">
          <p className="eyebrow text-brand">Made to order · synthetic test product</p>
          <h1 className="mt-2 text-3xl sm:text-4xl leading-tight break-words">{product.title}</h1>
          <PhotoPersonaliser handle={product.handle} title={product.title} definition={definition} />
          <p className="mt-6 text-xs text-muted">Test fixture for local development. Orders use synthetic data only and are never fulfilled.</p>
        </div>
      </div>
    </>
  );
}
