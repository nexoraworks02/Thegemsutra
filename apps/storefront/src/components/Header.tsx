import Link from "next/link";
import { CartBadge } from "./CartBadge";
import { Logo } from "./Logo";
import { BRAND_NAME } from "@/lib/brand";
import { isReviewMode } from "@/lib/review";

/**
 * Main navigation. Every link goes to real content on the page it names (the personalised ring
 * designs are the only collection the live store sells today; add categories here as they launch).
 */
const NAV = [
  { label: "Personalised rings", href: "/#collection" },
  { label: "How it works", href: "/#how-it-works" },
];

/** Client review preview: navigation into the static collection; no bag. */
const REVIEW_NAV = [
  { label: "Collection", href: "/collection" },
  { label: "Earrings", href: "/collection?category=earrings" },
  { label: "Rings", href: "/collection?category=rings" },
  { label: "Necklaces", href: "/collection?category=necklaces" },
  { label: "Bracelets", href: "/collection?category=bracelets" },
];

export function Header() {
  const review = isReviewMode();
  const nav = review ? REVIEW_NAV : NAV;
  return (
    <header className="sticky top-0 z-40 bg-ivory/95 backdrop-blur border-b border-line">
      <div className="bg-brand text-blush text-[11px] tracking-[0.18em] uppercase text-center py-2 px-4">
        Free delivery across Pakistan · Cash on delivery · 30-day returns
      </div>
      <div className="mx-auto max-w-7xl px-4 sm:px-6 h-16 sm:h-20 flex items-center justify-between gap-4 sm:gap-6">
        <Link href="/" aria-label={`${BRAND_NAME} home`} className="shrink-0 text-xl sm:text-2xl">
          <Logo tone="onLight" height={64} heightClass="h-12 sm:h-16" />
        </Link>
        <nav aria-label="Main" className="hidden md:flex items-center gap-8 text-[13px] tracking-[0.12em] uppercase">
          {nav.map((n) => (
            <Link key={n.label} href={n.href} className="py-1 border-b border-transparent hover:text-brand hover:border-brand transition-colors">
              {n.label}
            </Link>
          ))}
        </nav>
        <div className="flex items-center gap-5">
          {!review && <CartBadge />}
          {/* Mobile menu: native disclosure (keyboard + screen-reader friendly, works without JavaScript). */}
          <details className="mobile-menu md:hidden relative">
            <summary className="list-none cursor-pointer flex items-center gap-2 text-[12px] tracking-[0.12em] uppercase py-2" aria-label="Menu">
              <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden>
                <path d="M4 7h16M4 12h16M4 17h16" />
              </svg>
              <span>Menu</span>
            </summary>
            <nav aria-label="Main" className="absolute right-0 top-full mt-2 w-60 border border-line bg-paper shadow-soft py-2 z-50">
              <ul>
                {nav.map((n) => (
                  <li key={n.label}>
                    <Link href={n.href} className="block px-4 py-3 text-[13px] tracking-[0.1em] uppercase hover:bg-blush-tint hover:text-brand">
                      {n.label}
                    </Link>
                  </li>
                ))}
              </ul>
            </nav>
          </details>
        </div>
      </div>
    </header>
  );
}
