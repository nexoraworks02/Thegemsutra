import { existsSync } from "node:fs";
import path from "node:path";
import Link from "next/link";
import { HERO_DESKTOP_QUERY, HERO_FILE_NAMES, heroMedia } from "@/lib/hero-media";
import { HeroVideo } from "./HeroVideo";

/**
 * Cinematic homepage hero: campaign film behind editorial copy.
 * Desktop: landscape film, copy on the left over the dark velvet. Mobile (< 1024px): the genuine
 * vertical film, copy over the upper shadow and buttons over the lower velvet, so the pendant in the
 * middle of the frame stays clear. The stage has a fixed size, so nothing shifts while media loads.
 *
 * Without the media files (fresh clone, CI) it renders the same copy on a burgundy stage - never a
 * broken image or video.
 */
function mediaAvailable(local: boolean): boolean {
  if (!local) return true;
  const dir = path.join(process.cwd(), "public", "media", "hero");
  return HERO_FILE_NAMES.every((f) => existsSync(path.join(dir, f)));
}

const ALT = "Campaign film still: a gold pendant necklace with a single clear stone, worn against burgundy velvet";

export function VideoHero({ personaliseHref }: { personaliseHref: string }) {
  const media = heroMedia();
  const hasMedia = mediaAvailable(media.local);
  const ctas = (
    <>
      <Link href="#collection" className="btn-hero">
        Explore Collection
      </Link>
      <Link href={personaliseHref} className="btn-hero-ghost">
        Personalized Jewelry
      </Link>
    </>
  );

  return (
    <section className="hero" aria-labelledby="hero-title">
      <div className="hero-stage">
        {hasMedia && (
          <>
            <picture>
              <source media={HERO_DESKTOP_QUERY} srcSet={media.desktop.poster} width={media.desktop.width} height={media.desktop.height} />
              {/* Mobile: one poster chosen by the browser - 480px on small / low-density screens, the
                  approved 720px poster otherwise. Never both (no double download). */}
              {/* eslint-disable-next-line @next/next/no-img-element -- poster is the LCP image; served as-is (already optimised WebP) */}
              <img
                src={media.mobile.poster}
                srcSet={media.mobile.posterSmall ? `${media.mobile.posterSmall} 480w, ${media.mobile.poster} 720w` : undefined}
                sizes="100vw"
                width={media.mobile.width}
                height={media.mobile.height}
                alt={ALT}
                fetchPriority="high"
                decoding="async"
                className="hero-media"
              />
            </picture>
          </>
        )}
        <div className="hero-scrim" aria-hidden />

        <div className="hero-inner">
          <div className="hero-copy">
            <p className="eyebrow hero-eyebrow">THEGEMSUTRA · Fine Jewelry</p>
            <h1 id="hero-title" className="hero-title">
              Timeless Beauty.
              <br />
              <em>Uniquely Yours.</em>
            </h1>
            <p className="hero-text">Discover elegant jewelry designed to celebrate every meaningful moment.</p>
            <div className="hero-ctas hero-ctas-desktop">{ctas}</div>
          </div>
          <div className="hero-ctas hero-ctas-mobile">{ctas}</div>
        </div>

        {hasMedia && <p className="hero-note">Campaign film · jewelry shown is illustrative</p>}
        {/* After the copy in the DOM so keyboard users reach the buttons before the pause control. */}
        {hasMedia && <HeroVideo desktop={{ src: media.desktop.video, startAt: media.desktop.startAt }} mobile={{ src: media.mobile.video, startAt: media.mobile.startAt }} query={HERO_DESKTOP_QUERY} />}
      </div>
    </section>
  );
}
