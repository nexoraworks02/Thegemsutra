/**
 * Homepage campaign hero media (pure; unit-tested).
 *
 * The campaign film and its posters are NOT stored in Git. Locally they live in
 * `public/media/hero/` (git-ignored); in production NEXT_PUBLIC_HERO_MEDIA_BASE points at the
 * media host (e.g. https://media.example.com/hero) - see docs/hero-media.md. Same file names in
 * both places. File names are versioned (`-v2`): a changed file gets a new name, so the host can
 * cache every file as immutable.
 *
 * The footage is AI-generated campaign imagery: the jewelry it shows is illustrative and is never
 * presented as a specific product that can be bought.
 */

export const HERO_LOCAL_BASE = "/media/hero";

/** Viewports that get the landscape film; everything narrower gets the genuine vertical film. */
export const HERO_DESKTOP_QUERY = "(min-width: 1024px)";

export const HERO_FILES = {
  // v2: re-cut with dissolves and a seamless loop; the poster is the film's exact first frame.
  desktop: { video: "thegemsutra-hero-desktop-v2.mp4", poster: "hero-desktop-v2.webp", posterSmall: null, width: 1280, height: 720, startAt: 0 },
  // The approved poster is frame 28 of the vertical film: the first playback starts there, so the
  // film continues exactly from the poster (no jump when it fades in). Loops restart at 0.
  mobile: { video: "thegemsutra-hero-mobile.mp4", poster: "hero-mobile.webp", posterSmall: "hero-mobile-480.webp", width: 720, height: 1280, startAt: 28 / 24 },
} as const;

/** Every file the hero needs (used for the local availability check and the deployment checklist). */
export const HERO_FILE_NAMES: string[] = Object.values(HERO_FILES).flatMap((f) => [f.video, f.poster, ...(f.posterSmall ? [f.posterSmall] : [])]);

export interface HeroSource {
  video: string;
  poster: string;
  /** 480px-wide poster for small / low-density screens (mobile only) */
  posterSmall: string | null;
  width: number;
  height: number;
  /** seconds: where the first playback starts so it matches the poster */
  startAt: number;
}
export interface HeroMedia {
  desktop: HeroSource;
  mobile: HeroSource;
  /** true when the files are served from this app's own public/ folder */
  local: boolean;
}

/** Media base: a same-origin path ("/media/hero") or an https origin + path. Anything else -> local default. */
export function heroMediaBase(env: Record<string, string | undefined> = process.env): string {
  const raw = env.NEXT_PUBLIC_HERO_MEDIA_BASE?.trim().replace(/\/+$/, "");
  if (!raw) return HERO_LOCAL_BASE;
  if (/^\/(?!\/)[A-Za-z0-9/_-]*$/.test(raw)) return raw;
  try {
    const u = new URL(raw);
    if (u.protocol === "https:" && !u.username && !u.password && !u.search && !u.hash) return `${u.origin}${u.pathname.replace(/\/+$/, "")}`;
  } catch {
    /* fall through */
  }
  return HERO_LOCAL_BASE;
}

export function heroMedia(base: string = heroMediaBase()): HeroMedia {
  const at = (f: string) => `${base}/${f}`;
  const pick = (k: "desktop" | "mobile"): HeroSource => {
    const f = HERO_FILES[k];
    return { video: at(f.video), poster: at(f.poster), posterSmall: f.posterSmall ? at(f.posterSmall) : null, width: f.width, height: f.height, startAt: f.startAt };
  };
  return { desktop: pick("desktop"), mobile: pick("mobile"), local: base.startsWith("/") };
}
