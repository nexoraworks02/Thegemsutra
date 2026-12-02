import type { Metadata, Viewport } from "next";
import "@fontsource/playfair-display/400.css";
import "@fontsource/playfair-display/400-italic.css";
import "@fontsource/playfair-display/600.css";
import "@fontsource/montserrat/400.css";
import "@fontsource/montserrat/500.css";
import "@fontsource/montserrat/600.css";
import "./globals.css";
import { CartProvider } from "@/lib/cart";
import { Header } from "@/components/Header";
import { Footer } from "@/components/Footer";
import { BRAND_COLOR, BRAND_DESCRIPTION, BRAND_NAME, BRAND_TAGLINE, SITE_OPEN_GRAPH } from "@/lib/brand";
import { ReviewBanner } from "@/components/review/ReviewParts";
import { isReviewMode } from "@/lib/review";
import { siteUrl } from "@/lib/site";

const SITE = isReviewMode() ? null : siteUrl();

export const metadata: Metadata = {
  // Canonical and social URLs are absolute only for the real public origin (NEXT_PUBLIC_SITE_URL).
  ...(SITE ? { metadataBase: SITE } : {}),
  title: {
    default: `${BRAND_NAME} - ${BRAND_TAGLINE}`,
    template: `%s | ${BRAND_NAME}`,
  },
  description: BRAND_DESCRIPTION,
  applicationName: BRAND_NAME,
  openGraph: { ...SITE_OPEN_GRAPH, title: `${BRAND_NAME} - ${BRAND_TAGLINE}`, description: BRAND_DESCRIPTION },
  twitter: { card: "summary_large_image", title: `${BRAND_NAME} - ${BRAND_TAGLINE}`, description: BRAND_DESCRIPTION },
  formatDetection: { telephone: false },
  // Client review preview: never indexed (access is protected separately; noindex is not protection).
  ...(isReviewMode() ? { robots: { index: false, follow: false, nocache: true } } : {}),
};

export const viewport: Viewport = {
  themeColor: BRAND_COLOR,
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className="h-full antialiased">
      <body className="min-h-full flex flex-col">
        <a href="#main" className="skip-link">Skip to content</a>
        <CartProvider>
          <Header />
          {isReviewMode() && <ReviewBanner />}
          <main id="main" tabIndex={-1} className="flex-1 focus:outline-none">{children}</main>
          <Footer />
        </CartProvider>
      </body>
    </html>
  );
}
