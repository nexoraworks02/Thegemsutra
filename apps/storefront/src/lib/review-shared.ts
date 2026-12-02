/**
 * Pure parts of the client review catalog snapshot (types, strict validation, image URLs).
 * Unit-tested; the build-time loader is in review-catalog.ts.
 */
export const REVIEW_SCHEMA = "thegemsutra.review-catalog";

export interface ReviewPhoto {
  id: string; // ph_<16 hex>
  role: string;
  width: number;
  height: number;
  full: string; // derivative file name (largest WebP <= 1200 px)
  thumb: string; // derivative file name (<= 800 px)
}
export interface ReviewProduct {
  handle: string; // gs-ear-003
  gsId: string;
  title: string; // provisional working title
  category: string;
  photos: ReviewPhoto[];
}
export interface ReviewDesign {
  styleCode: string;
  name: string;
  image: string | null; // file name under <REVIEW_IMAGE_BASE>/rings/ (pre-rendered sample), if any
}
export interface ReviewCatalog {
  schema: typeof REVIEW_SCHEMA;
  version: 1;
  generatedAt: string;
  products: ReviewProduct[];
  personalisedDesigns: ReviewDesign[];
}

const PHOTO_RE = /^ph_[0-9a-f]{16}$/;
const FILE_RE = /^w\d{2,4}-[0-9a-f]{10}\.webp$/;
const HANDLE_RE = /^gs-(ear|nck|brc|rng|acc|set|oth)-\d{3}$/;

/** Strict validation: anything unexpected (paths, prices, odd file names) rejects the whole snapshot. */
export function parseReviewCatalog(raw: unknown): ReviewCatalog | null {
  const c = raw as Partial<ReviewCatalog> | null;
  if (!c || c.schema !== REVIEW_SCHEMA || c.version !== 1 || !Array.isArray(c.products)) return null;
  const json = JSON.stringify(c);
  if (/[A-Za-z]:[\\/]|\/Users\/|Downloads|\.jpe?g|"price"|"stock"|"amount"/i.test(json)) return null;
  for (const p of c.products) {
    if (!HANDLE_RE.test(p?.handle ?? "") || typeof p.title !== "string" || !p.title.trim() || typeof p.category !== "string" || !Array.isArray(p.photos)) return null;
    for (const ph of p.photos) if (!PHOTO_RE.test(ph?.id ?? "") || !FILE_RE.test(ph.full ?? "") || !FILE_RE.test(ph.thumb ?? "") || !(ph.width > 0) || !(ph.height > 0)) return null;
  }
  for (const d of c.personalisedDesigns ?? []) if (!/^JS\d{4}$/.test(d?.styleCode ?? "") || (d.image !== null && !/^[A-Z0-9]+\.webp$/.test(d.image ?? ""))) return null;
  return { ...(c as ReviewCatalog), personalisedDesigns: c.personalisedDesigns ?? [] };
}

/** Photo URL, or null when photos are not (yet) authorised for this preview. */
export function reviewImageUrl(photo: ReviewPhoto, size: "full" | "thumb"): string | null {
  const base = (process.env.REVIEW_IMAGE_BASE ?? "").trim().replace(/\/$/, "");
  if (!base || !/^(\/[a-z0-9-]+)+$|^https:\/\/[a-z0-9.-]+(\/[a-z0-9-]+)*$/i.test(base)) return null;
  return `${base}/${photo.id}/${size === "full" ? photo.full : photo.thumb}`;
}
export function reviewRingImageUrl(file: string | null): string | null {
  const base = (process.env.REVIEW_IMAGE_BASE ?? "").trim().replace(/\/$/, "");
  if (!file || !base) return null;
  return `${base}/rings/${file}`;
}

export const reviewCategories = (c: ReviewCatalog) => {
  const m = new Map<string, number>();
  for (const p of c.products) m.set(p.category, (m.get(p.category) ?? 0) + 1);
  return [...m.entries()].map(([label, count]) => ({ key: label.toLowerCase(), label, count })).sort((a, b) => a.label.localeCompare(b.label));
};
