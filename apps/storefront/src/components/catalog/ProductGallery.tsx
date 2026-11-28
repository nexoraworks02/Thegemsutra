"use client";

import { ImageGallery } from "@/components/shop/ImageGallery";
import { demoImageUrl, demoSrcSet, galleryImages, type DemoImage } from "@/lib/catalog-shared";

/** DEMO catalog gallery: demo images (sized by the image service) in the shared gallery. */
export function ProductGallery({ images, title }: { images: DemoImage[]; title: string }) {
  return (
    <ImageGallery
      title={title}
      images={galleryImages(images).map((im) => ({
        key: im.asset,
        src: demoImageUrl(im.asset, "full", 800),
        srcSet: demoSrcSet(im.asset, "full", [600, 800, 1200]),
        large: demoImageUrl(im.asset, "full", 1200),
        thumb: demoImageUrl(im.asset, "card", 120),
        alt: im.alt,
      }))}
    />
  );
}
