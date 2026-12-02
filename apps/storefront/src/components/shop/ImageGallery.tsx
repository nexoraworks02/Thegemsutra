"use client";

import { useEffect, useRef, useState } from "react";
import { galleryHasNavigation, galleryStep } from "@/lib/catalog-shared";

/**
 * Product gallery: main image (whole image always visible - `object-contain`, original aspect
 * ratio), hover zoom with a mouse, thumbnails when there is more than one image, and a full-screen
 * viewer (click / tap) with zoom and pan. Keyboard: arrows switch images, Escape closes the viewer.
 * Shows exactly the images it is given - no extra views are generated.
 */
export interface GalleryImage {
  key: string;
  src: string; // main view
  srcSet?: string;
  large: string; // full-screen viewer
  thumb: string; // thumbnail button
  alt: string;
}

function lockPageScroll(): () => void {
  const body = document.body;
  const previous = body.style.overflow;
  body.style.overflow = "hidden";
  return () => {
    body.style.overflow = previous;
  };
}

export function ImageGallery({ images, title, sizes = "(min-width: 1024px) 50vw, 100vw" }: { images: GalleryImage[]; title: string; sizes?: string }) {
  const [index, setIndex] = useState(0);
  const [hover, setHover] = useState<{ x: number; y: number } | null>(null);
  const [viewer, setViewer] = useState(false);
  const [zoomed, setZoomed] = useState(false);
  const closeRef = useRef<HTMLButtonElement>(null);
  const openerRef = useRef<HTMLButtonElement>(null);
  const count = images.length;
  const current = images[Math.min(index, Math.max(0, count - 1))];
  const hasNav = galleryHasNavigation(count);
  const go = (d: number) => setIndex((i) => galleryStep(i, d, count));

  useEffect(() => {
    if (!viewer) return;
    const unlockScroll = lockPageScroll();
    closeRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setViewer(false);
      else if (galleryHasNavigation(count) && (e.key === "ArrowRight" || e.key === "ArrowLeft")) {
        setZoomed(false);
        const d = e.key === "ArrowRight" ? 1 : -1;
        setIndex((i) => galleryStep(i, d, count));
      }
    };
    window.addEventListener("keydown", onKey);
    const opener = openerRef.current;
    return () => {
      unlockScroll();
      window.removeEventListener("keydown", onKey);
      opener?.focus();
    };
  }, [viewer, count]);

  if (!current) return <div className="aspect-square tile" aria-label="No photo available" />;

  return (
    <div>
      <button
        ref={openerRef}
        type="button"
        onClick={() => (setZoomed(false), setViewer(true))}
        onMouseMove={(e) => {
          if (!window.matchMedia("(hover: hover)").matches) return; // no hover zoom on touch screens
          const r = e.currentTarget.getBoundingClientRect();
          setHover({ x: ((e.clientX - r.left) / r.width) * 100, y: ((e.clientY - r.top) / r.height) * 100 });
        }}
        onMouseLeave={() => setHover(null)}
        onKeyDown={(e) => {
          if (hasNav && (e.key === "ArrowRight" || e.key === "ArrowLeft")) {
            e.preventDefault();
            go(e.key === "ArrowRight" ? 1 : -1);
          }
        }}
        className="relative block w-full aspect-square overflow-hidden rounded-sm tile cursor-zoom-in"
        aria-label={`Open full-screen view of ${title}${hasNav ? `, photo ${index + 1} of ${count}` : ""}`}
      >
        {/* eslint-disable-next-line @next/next/no-img-element -- served by the image service */}
        <img
          key={current.key}
          src={current.src}
          srcSet={current.srcSet}
          sizes={current.srcSet ? sizes : undefined}
          alt={current.alt}
          fetchPriority={index === 0 ? "high" : "auto"}
          decoding="async"
          className="h-full w-full object-contain transition-transform duration-200 ease-out"
          style={hover ? { transform: "scale(2)", transformOrigin: `${hover.x}% ${hover.y}%` } : undefined}
        />
        <span className="absolute right-3 bottom-3 bg-white/90 border border-line px-2 py-1 text-[11px] text-muted pointer-events-none">
          <span className="hidden [@media(hover:hover)]:inline">Hover to zoom · click to enlarge</span>
          <span className="[@media(hover:hover)]:hidden">Tap to enlarge</span>
        </span>
      </button>

      {hasNav && (
        <ul className="mt-3 flex gap-2" aria-label="Product images">
          {images.map((im, i) => (
            <li key={im.key}>
              <button
                type="button"
                onClick={() => setIndex(i)}
                aria-label={`Show photo ${i + 1} of ${count}`}
                aria-current={i === index ? "true" : undefined}
                className={`option block h-16 w-16 sm:h-20 sm:w-20 overflow-hidden bg-paper ${i === index ? "option-active" : ""}`}
              >
                {/* eslint-disable-next-line @next/next/no-img-element -- thumbnail */}
                <img src={im.thumb} alt="" loading="lazy" className="h-full w-full object-contain" />
              </button>
            </li>
          ))}
        </ul>
      )}

      {viewer && (
        <div role="dialog" aria-modal="true" aria-label={`${title} - full-screen image`} className="fixed inset-0 z-50 bg-ink/95 flex flex-col">
          <div className="flex items-center justify-between gap-3 px-4 py-3 text-white text-sm">
            <span className="truncate">
              {title}
              {hasNav && <span className="text-white/60"> · {index + 1} / {count}</span>}
            </span>
            <div className="flex shrink-0 gap-2">
              <button type="button" onClick={() => setZoomed((z) => !z)} className="border border-white/40 px-3 py-1.5 hover:bg-white/10" aria-pressed={zoomed}>
                {zoomed ? "Fit to screen" : "Zoom in"}
              </button>
              <button ref={closeRef} type="button" onClick={() => setViewer(false)} className="border border-white/40 px-3 py-1.5 hover:bg-white/10">
                Close
              </button>
            </div>
          </div>
          <div className={`relative flex-1 ${zoomed ? "overflow-auto" : "overflow-hidden flex items-center justify-center"}`}>
            {/* eslint-disable-next-line @next/next/no-img-element -- served by the image service */}
            <img
              src={current.large}
              alt={current.alt}
              onClick={() => setZoomed((z) => !z)}
              className={zoomed ? "max-w-none w-[200%] sm:w-[1200px] cursor-zoom-out" : "max-h-full max-w-full object-contain cursor-zoom-in p-2"}
            />
            {hasNav && !zoomed && (
              <>
                <button type="button" onClick={() => go(-1)} aria-label="Previous photo" className="absolute left-2 top-1/2 -translate-y-1/2 bg-white/90 px-3 py-2 text-ink">
                  ‹
                </button>
                <button type="button" onClick={() => go(1)} aria-label="Next photo" className="absolute right-2 top-1/2 -translate-y-1/2 bg-white/90 px-3 py-2 text-ink">
                  ›
                </button>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
