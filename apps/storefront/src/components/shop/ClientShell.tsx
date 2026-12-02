import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { clientTestEnabled } from "@/lib/client-guard";
export { TestOnlyTag } from "./TestOnlyTag";

/** Never indexed or cached by search engines. */
export const CLIENT_ROBOTS: Metadata["robots"] = { index: false, follow: false, nocache: true };

/**
 * Wrapper for every CLIENT TEST catalog page (local development and testing only). The pages
 * exist only in `next dev` or a local build with ENABLE_CLIENT_TEST_CATALOG=true, are guarded by
 * Proxy (loopback + flag), are not linked from the store navigation, and always show the banner.
 */
export function ClientShell({ children, banner = "client" }: { children: React.ReactNode; banner?: "client" | "personalise" }) {
  if (!clientTestEnabled()) notFound();
  return (
    <>
      {banner === "personalise" ? <PersonaliseTestBanner /> : <ClientTestBanner />}
      <div className="mx-auto max-w-7xl px-4 sm:px-6 pt-8 pb-20">{children}</div>
    </>
  );
}

export function ClientTestBanner() {
  return (
    <div role="note" className="bg-ink text-white">
      <div className="mx-auto max-w-7xl px-4 sm:px-6 py-2 text-[12px] leading-snug flex flex-wrap items-center gap-x-3 gap-y-1">
        <span className="eyebrow text-blush">Test listings</span>
        <span>Real product photos with provisional names. Prices and stock are synthetic test values. Not for sale - local testing only.</span>
      </div>
    </div>
  );
}

export function PersonaliseTestBanner() {
  return (
    <div role="note" className="bg-ink text-white">
      <div className="mx-auto max-w-7xl px-4 sm:px-6 py-2 text-[12px] leading-snug flex flex-wrap items-center gap-x-3 gap-y-1">
        <span className="eyebrow text-blush">Synthetic test fixture</span>
        <span>Photo personalisation test with made-up options and prices. Not a real product, not for sale - local testing only.</span>
      </div>
    </div>
  );
}
