/**
 * Client catalog (real THEGEMSUTRA product photos) - config + manifest schema v1.
 *
 * The CONFIG is the human-reviewed grouping of client photos into provisional products. It lives in
 * the private asset vault (never in this public repository) because it names client files.
 * The MANIFEST is generated from config + source photos: products, ordered galleries, photo
 * checksums and image derivatives. One numbered version per change; `current.json` points at one.
 *
 * Status model - four independent questions, never inferred from each other:
 *   grouping:       "visually-reviewed" | "needs-review"                (our reading of the photos)
 *   identity:       "unconfirmed" | "client-confirmed"                  (is this one real product?)
 *   specifications: "unconfirmed" | "client-confirmed"                  (price, metal, stones, sizes...)
 *   publication:    "not-approved" | "approved"                         (may real customers buy it?)
 * Any "client-confirmed" / "approved" value REQUIRES an evidence record (who, when, reference).
 * Provisional text is always tagged `status: "provisional"` and is never a confirmed fact.
 */

export const CONFIG_SCHEMA = "thegemsutra.client-catalog-config";
export const MANIFEST_SCHEMA = "thegemsutra.client-catalog-manifest";
export const CATEGORIES = ["necklaces", "bracelets", "earrings", "rings", "cufflinks", "sets", "other"] as const;
export type Category = (typeof CATEGORIES)[number];
export const CLASSIFICATIONS = ["standard", "potentially-personalised", "uncertain"] as const;
export const CONFIDENCE = ["high", "medium", "single", "review"] as const;
export const ROLES = ["product-shot", "model-shot", "studio-render"] as const;
export type Role = (typeof ROLES)[number];

export interface Evidence {
  by: string;
  date: string; // YYYY-MM-DD
  reference: string; // e.g. "client email 2026-12-02", "signed review sheet v1"
}
export interface StatusBlock {
  grouping: "visually-reviewed" | "needs-review";
  identity: "unconfirmed" | "client-confirmed";
  specifications: "unconfirmed" | "client-confirmed";
  publication: "not-approved" | "approved";
  evidence?: { identity?: Evidence; specifications?: Evidence; publication?: Evidence };
}

export interface ConfigProduct {
  id: string; // GS-<CAT>-NNN, stable forever
  category: Category;
  title: string; // provisional working title
  description?: string; // provisional, optional
  classification: (typeof CLASSIFICATIONS)[number];
  personalisation?: string; // what is VISIBLE in photos - never a confirmed capability
  confidence: (typeof CONFIDENCE)[number];
  reviewNotes?: string;
  gallery: { file: string; role: Role }[]; // ordered: first = primary
  excluded?: { file: string; reason: string }[]; // files belonging to the group but not shown (duplicates)
  firstBatch?: boolean;
  retired?: boolean; // IDs are never deleted; a retired product keeps its ID
  status: StatusBlock;
  /** Confirmed facts go here only with specifications evidence; everything else stays pending. */
  facts?: Record<string, unknown>;
}

export interface Config {
  schema: typeof CONFIG_SCHEMA;
  schemaVersion: 1;
  sourceLabel: string; // human label of the source folder (no absolute paths)
  duplicates: {
    byteIdentical: [string, string][]; // [original, copy]
    samePhoto: [string, string][]; // same photograph re-saved: [kept, duplicate]
    editedCopies: [string, string, string][]; // distinct photos (possible variants) - NEVER merged
  };
  products: ConfigProduct[];
}

export interface Derivative {
  format: "webp" | "avif";
  width: number;
  height: number;
  file: string; // relative to the vault
  sha256: string;
  bytes: number;
}
export interface ManifestPhoto {
  id: string; // ph_<first 16 hex of the source SHA-256>
  sha256: string;
  sourceFiles: string[]; // every original filename with these exact bytes
  original: string; // vault-relative path of the preserved original
  width: number;
  height: number;
  aspect: number;
  role: Role;
  duplicateOf?: string; // photo id (same photograph re-saved) - not used in galleries
  editedCopyOf?: string; // distinct photo derived from another one (possible variant)
  derivatives: Derivative[];
}
export interface ManifestProduct {
  id: string;
  category: Category;
  title: { value: string; status: "provisional" | "client-confirmed" };
  description: { value: string | null; status: "provisional" | "client-confirmed" };
  classification: ConfigProduct["classification"];
  personalisation: { visible: string | null; status: "unconfirmed" | "client-confirmed" };
  confidence: ConfigProduct["confidence"];
  reviewNotes: string | null;
  primaryPhoto: string;
  gallery: { photo: string; role: Role; order: number }[];
  excluded: { file: string; reason: string }[];
  missing: string[];
  status: StatusBlock;
  firstBatch: boolean;
  retired: boolean;
}
export interface Manifest {
  schema: typeof MANIFEST_SCHEMA;
  schemaVersion: 1;
  version: string; // v0001
  createdAt: string;
  sourceLabel: string;
  sourceFingerprint: string; // sha256 over sorted "name:sha256" of the whole source folder
  configFingerprint: string;
  derivativeSpec: string; // encoder settings fingerprint
  photos: ManifestPhoto[];
  products: ManifestProduct[];
}

export interface Issue {
  severity: "error" | "warning" | "info";
  field: string;
  message: string;
}

const ID_RE = /^GS-(NCK|BRC|EAR|RNG|ACC|SET|OTH)-\d{3}$/;
const PREFIX: Record<Category, string> = { necklaces: "NCK", bracelets: "BRC", earrings: "EAR", rings: "RNG", cufflinks: "ACC", sets: "SET", other: "OTH" };
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const validEvidence = (e: unknown): e is Evidence =>
  isObj(e) && typeof e.by === "string" && e.by.trim().length > 1 && typeof e.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(e.date) && typeof e.reference === "string" && e.reference.trim().length > 3;

export const BASE_MISSING = ["final title", "description", "price", "metal / finish", "stones", "sizes", "stock or made-to-order"];

/** Structural validation of the reviewed config (no file access). */
export function validateConfig(input: unknown): { issues: Issue[]; config: Config | null } {
  const issues: Issue[] = [];
  const err = (field: string, message: string) => issues.push({ severity: "error", field, message });
  if (!isObj(input)) return { issues: [{ severity: "error", field: "(root)", message: "Config must be an object." }], config: null };
  if (input.schema !== CONFIG_SCHEMA) err("schema", `Expected "${CONFIG_SCHEMA}".`);
  if (input.schemaVersion !== 1) {
    err("schemaVersion", `Unsupported schemaVersion ${JSON.stringify(input.schemaVersion)}.`);
    return { issues, config: null };
  }
  if (typeof input.sourceLabel !== "string" || /[a-z]:[\\/]|^\/|\\/i.test(input.sourceLabel)) err("sourceLabel", "Use a plain label, not a path.");
  const d = input.duplicates as Config["duplicates"] | undefined;
  if (!isObj(d) || !Array.isArray(d.byteIdentical) || !Array.isArray(d.samePhoto) || !Array.isArray(d.editedCopies)) err("duplicates", "duplicates.byteIdentical / samePhoto / editedCopies must be lists.");
  if (!Array.isArray(input.products) || !input.products.length) {
    err("products", "At least one product is required.");
    return { issues, config: null };
  }
  const ids = new Set<string>();
  const used = new Map<string, string>();
  (input.products as unknown[]).forEach((p, i) => {
    const f = `products[${i}]`;
    if (!isObj(p)) return err(f, "Must be an object.");
    const id = String(p.id ?? "");
    if (!ID_RE.test(id)) err(`${f}.id`, `"${id}" is not a GS-<CAT>-NNN id.`);
    if (ids.has(id)) err(`${f}.id`, `Duplicate id ${id}.`);
    ids.add(id);
    if (!(CATEGORIES as readonly string[]).includes(String(p.category))) err(`${f}.category`, `Unknown category ${String(p.category)}.`);
    else if (ID_RE.test(id) && id.split("-")[1] !== PREFIX[p.category as Category]) err(`${f}.id`, `${id} does not match category ${String(p.category)}.`);
    if (typeof p.title !== "string" || p.title.trim().length < 3) err(`${f}.title`, "A provisional title is required.");
    if (!(CLASSIFICATIONS as readonly string[]).includes(String(p.classification))) err(`${f}.classification`, "Unknown classification.");
    if (!(CONFIDENCE as readonly string[]).includes(String(p.confidence))) err(`${f}.confidence`, "Unknown confidence.");
    const g = p.gallery as ConfigProduct["gallery"];
    if (!Array.isArray(g) || !g.length) err(`${f}.gallery`, "At least one photo is required.");
    else g.forEach((im, j) => {
      if (!isObj(im) || typeof im.file !== "string" || !im.file) return err(`${f}.gallery[${j}]`, "Needs a file name.");
      if (/[\\/]/.test(im.file)) err(`${f}.gallery[${j}]`, "File names only, no paths.");
      if (!(ROLES as readonly string[]).includes(String(im.role))) err(`${f}.gallery[${j}].role`, "Unknown role.");
      const owner = used.get(im.file);
      if (owner) err(`${f}.gallery[${j}]`, `${im.file} is already in ${owner}; one photo belongs to one product.`);
      used.set(im.file, id);
    });
    for (const [j, ex] of ((p.excluded as ConfigProduct["excluded"]) ?? []).entries()) {
      if (used.has(ex.file)) err(`${f}.excluded[${j}]`, `${ex.file} is also shown in ${used.get(ex.file)}.`);
      used.set(ex.file, id);
    }
    // status + evidence rules
    const s = p.status as StatusBlock | undefined;
    if (!isObj(s)) return err(`${f}.status`, "status block required.");
    if (!["visually-reviewed", "needs-review"].includes(s.grouping)) err(`${f}.status.grouping`, "Invalid grouping status.");
    for (const k of ["identity", "specifications"] as const) {
      if (!["unconfirmed", "client-confirmed"].includes(s[k])) err(`${f}.status.${k}`, `Invalid ${k} status.`);
      if (s[k] === "client-confirmed" && !validEvidence(s.evidence?.[k])) err(`${f}.status.${k}`, `"client-confirmed" requires evidence (by, date, reference).`);
    }
    if (!["not-approved", "approved"].includes(s.publication)) err(`${f}.status.publication`, "Invalid publication status.");
    if (s.publication === "approved") {
      if (!validEvidence(s.evidence?.publication)) err(`${f}.status.publication`, '"approved" requires evidence (by, date, reference).');
      if (s.identity !== "client-confirmed" || s.specifications !== "client-confirmed") err(`${f}.status.publication`, "A product can only be approved after identity AND specifications are client-confirmed.");
    }
    if (p.facts !== undefined && s.specifications !== "client-confirmed") err(`${f}.facts`, "Facts may only be recorded once specifications are client-confirmed.");
  });
  return issues.some((i) => i.severity === "error") ? { issues, config: null } : { issues, config: input as unknown as Config };
}

/** Missing-information list for a product: everything not backed by confirmed specifications. */
export function missingFor(p: ConfigProduct): string[] {
  if (p.status.specifications === "client-confirmed") return [];
  const m = [...BASE_MISSING];
  if (p.classification !== "standard") m.push("personalisation rules (if any)");
  if (p.confidence !== "high") m.push("confirm grouping");
  return m;
}
