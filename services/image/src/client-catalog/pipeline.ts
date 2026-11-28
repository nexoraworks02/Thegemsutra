/**
 * Client catalog asset pipeline (C1). No Medusa, no storefront.
 *
 *   source (read-only)  ->  vault/originals/<aa>/<sha256>.<ext>      exact byte copies, never edited
 *                       ->  vault/provenance.json                    filenames, sizes, mtimes, checksums, history
 *   config (reviewed)   ->  vault/derivatives/<photoId>/w<W>-<sha10>.<webp|avif>
 *                       ->  vault/manifests/vNNNN.json + current.json + reports/vNNNN.json
 *                       ->  vault/medusa-map.json                    GS id -> future Medusa id (never auto-filled)
 *
 * Safety: the source folder is only read; files are size-capped and fully decoded before use;
 * previously recorded source files that changed or vanished stop the run; declared duplicates are
 * verified (byte-identical by checksum, same-photo by pixel comparison) and edited copies are never
 * merged; derivatives never upscale or crop and keep the aspect ratio; every write is atomic;
 * an identical run writes nothing; versions can be rolled back by moving `current.json`.
 */
import { createHash } from "node:crypto";
import { closeSync, copyFileSync, constants, existsSync, fstatSync, mkdirSync, openSync, readFileSync, readSync, readdirSync, realpathSync, renameSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import sharp from "sharp";
import { MANIFEST_SCHEMA, missingFor, validateConfig, type Config, type Derivative, type Issue, type Manifest, type ManifestPhoto, type ManifestProduct, type Role } from "./schema";

export const VAULT_MARKER = ".thegemsutra-client-vault";
export const LIMITS = { fileBytes: 60 * 1024 * 1024, configBytes: 4 * 1024 * 1024, pixels: 100_000_000 } as const;
export const DERIVATIVE_WIDTHS = [400, 800, 1200, 1600, 2048] as const;
export const ENCODERS = { webp: { quality: 82, effort: 5 }, avif: { quality: 55, effort: 4 } } as const;
export const DERIVATIVE_SPEC = createHash("sha256").update(JSON.stringify({ v: 1, widths: DERIVATIVE_WIDTHS, enc: ENCODERS, icc: "srgb", fit: "inside", enlarge: false })).digest("hex").slice(0, 16);
/** Two photos are "the same photograph" only if no 16x16 block differs by more than this mean grey level (0-255). */
export const SAME_PHOTO_MAX_BLOCK_DIFF = 6;
const IMAGE_EXT = /\.(jpe?g|png|webp)$/i;

export interface SourceFile {
  name: string;
  abs: string;
  bytes: number;
  mtime: string;
  sha256: string;
  width: number;
  height: number;
  dhash: string;
  decodeError?: string;
}
export interface RunOptions {
  source: string;
  vault: string;
  config: string;
  mode: "plan" | "apply";
  acceptSourceChanges?: boolean;
  now?: Date;
  concurrency?: number;
}
export interface RunReport {
  ok: boolean;
  mode: "plan" | "apply";
  unchanged: boolean;
  version: string | null;
  issues: Issue[];
  source: { files: number; uniqueContents: number; fingerprint: string; newFiles: string[]; changedFiles: string[]; missingFiles: string[]; unassigned: string[] };
  photos: { unique: number; inGalleries: number; samePhotoDuplicates: number; byteIdenticalCopies: number; editedCopies: number };
  originals: { copied: number; alreadyInVault: number };
  derivatives: { total: number; generated: number; reused: number; webp: number; avif: number };
  products: number;
  diff: { added: string[]; retired: string[]; titleChanged: string[]; galleryChanged: string[]; statusChanged: string[]; photosAdded: string[]; photosRemoved: string[] } | null;
  nearDuplicateCandidates: { a: string; b: string; distance: number }[];
}

// ------------------------------------------------------------------ small helpers

const sha = (b: Buffer | string) => createHash("sha256").update(b).digest("hex");
const photoIdOf = (sha256: string) => `ph_${sha256.slice(0, 16)}`;
const inside = (child: string, parent: string) => {
  const rel = path.relative(parent, child);
  return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
};
function readCapped(abs: string, max: number): Buffer | null {
  const fd = openSync(abs, "r");
  try {
    const st = fstatSync(fd);
    if (!st.isFile() || st.size > max) return null;
    const buf = Buffer.alloc(st.size);
    let off = 0;
    while (off < st.size) {
      const n = readSync(fd, buf, off, st.size - off, off);
      if (n <= 0) break;
      off += n;
    }
    return buf.subarray(0, off);
  } finally {
    closeSync(fd);
  }
}
function writeAtomic(file: string, data: Buffer | string) {
  mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  writeFileSync(tmp, data);
  renameSync(tmp, file);
}
const readJson = <T>(file: string): T | null => {
  try {
    return JSON.parse(readFileSync(file, "utf8")) as T;
  } catch {
    return null;
  }
};
async function dhash(buf: Buffer) {
  const px = await sharp(buf).rotate().greyscale().resize(17, 16, { fit: "fill" }).raw().toBuffer();
  let bits = "";
  for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) bits += px[y * 17 + x]! > px[y * 17 + x + 1]! ? "1" : "0";
  return bits;
}
const hamming = (a: string, b: string) => [...a].reduce((n, c, i) => n + (c === b[i] ? 0 : 1), 0);
/**
 * Largest mean grey difference over 16x16-pixel blocks at full resolution (0-255). A photo re-saved
 * without edits stays near 0 everywhere; a local edit (a stone added, a charm moved) shows up as at
 * least one block with a large difference even when the image-wide average is tiny.
 * Different dimensions = not the same photograph (Infinity).
 */
async function maxBlockDiff(a: Buffer, b: Buffer) {
  const load = (x: Buffer) => sharp(x, { limitInputPixels: LIMITS.pixels }).rotate().greyscale().raw().toBuffer({ resolveWithObject: true });
  const [x, y] = await Promise.all([load(a), load(b)]);
  if (x.info.width !== y.info.width || x.info.height !== y.info.height) return Infinity;
  const W = x.info.width, H = x.info.height, B = 16;
  let worst = 0;
  for (let by = 0; by < H; by += B) for (let bx = 0; bx < W; bx += B) {
    let s = 0, n = 0;
    for (let yy = by; yy < Math.min(by + B, H); yy++) for (let xx = bx; xx < Math.min(bx + B, W); xx++) {
      const i = yy * W + xx;
      s += Math.abs(x.data[i]! - y.data[i]!);
      n++;
    }
    worst = Math.max(worst, s / n);
  }
  return worst;
}
async function pool<T>(items: T[], n: number, fn: (t: T) => Promise<void>) {
  let i = 0;
  await Promise.all(Array.from({ length: Math.max(1, n) }, async () => {
    while (i < items.length) await fn(items[i++]!);
  }));
}

// ------------------------------------------------------------------ source scan (read-only)

export async function scanSource(dir: string, issues: Issue[]): Promise<SourceFile[]> {
  const root = realpathSync(dir);
  const out: SourceFile[] = [];
  for (const e of readdirSync(root, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))) {
    if (e.isSymbolicLink()) {
      issues.push({ severity: "warning", field: e.name, message: "Symbolic link skipped." });
      continue;
    }
    if (!e.isFile()) continue;
    if (!IMAGE_EXT.test(e.name)) {
      issues.push({ severity: "info", field: e.name, message: "Not an image file type; ignored." });
      continue;
    }
    const abs = path.join(root, e.name);
    const buf = readCapped(abs, LIMITS.fileBytes);
    if (!buf) {
      issues.push({ severity: "warning", field: e.name, message: `Over ${LIMITS.fileBytes / 1048576} MB or unreadable; skipped.` });
      continue;
    }
    const st = statSync(abs);
    const f: SourceFile = { name: e.name, abs, bytes: buf.length, mtime: st.mtime.toISOString(), sha256: sha(buf), width: 0, height: 0, dhash: "" };
    try {
      const meta = await sharp(buf, { limitInputPixels: LIMITS.pixels, failOn: "warning" }).metadata();
      await sharp(buf, { limitInputPixels: LIMITS.pixels, failOn: "warning" }).stats(); // full decode
      const swap = (meta.orientation ?? 1) >= 5;
      f.width = (swap ? meta.height : meta.width) ?? 0;
      f.height = (swap ? meta.width : meta.height) ?? 0;
      f.dhash = await dhash(buf);
    } catch (err) {
      f.decodeError = (err as Error).message;
    }
    out.push(f);
  }
  return out;
}

// ------------------------------------------------------------------ vault + versions

export function listVersions(vault: string) {
  const d = path.join(vault, "manifests");
  return existsSync(d) ? readdirSync(d).filter((f) => /^v\d{4}\.json$/.test(f)).map((f) => f.slice(0, 5)).sort() : [];
}
export function currentVersion(vault: string): string | null {
  const v = readJson<{ version?: string }>(path.join(vault, "current.json"))?.version;
  return v && /^v\d{4}$/.test(v) && existsSync(path.join(vault, "manifests", `${v}.json`)) ? v : null;
}
export function readManifest(vault: string, version = currentVersion(vault)): Manifest | null {
  if (!version) return null;
  const m = readJson<Manifest>(path.join(vault, "manifests", `${version}.json`));
  return m && m.schema === MANIFEST_SCHEMA ? m : null;
}
export function activateVersion(vault: string, version: string) {
  if (!listVersions(vault).includes(version)) throw new Error(`Version ${version} does not exist.`);
  writeAtomic(path.join(vault, "current.json"), JSON.stringify({ version, activatedAt: new Date().toISOString() }, null, 2));
}
export function rollback(vault: string): string {
  const cur = currentVersion(vault);
  const older = listVersions(vault).filter((v) => !cur || v < cur);
  const prev = older[older.length - 1];
  if (!prev) throw new Error("There is no earlier version to roll back to.");
  activateVersion(vault, prev);
  return prev;
}
function vaultProblem(vault: string, source: string): string | null {
  const v = path.resolve(vault);
  let s = source;
  try {
    s = realpathSync(source);
  } catch {
    return `Source folder not found.`;
  }
  if (inside(v, s) || inside(s, v)) return "The vault and the source folder must not contain each other.";
  if (existsSync(v)) {
    if (!statSync(v).isDirectory()) return "Vault path exists and is not a folder.";
    if (readdirSync(v).length && !existsSync(path.join(v, VAULT_MARKER))) return `Vault folder is not empty and has no ${VAULT_MARKER} marker; refusing to write into it.`;
  }
  // Inside a git working tree the vault would risk being committed: refuse.
  let d = existsSync(v) ? v : path.dirname(v);
  while (!existsSync(d)) d = path.dirname(d);
  for (;;) {
    if (existsSync(path.join(d, ".git"))) return "The vault must be outside any Git repository (client photos are private).";
    const up = path.dirname(d);
    if (up === d) break;
    d = up;
  }
  return null;
}

// ------------------------------------------------------------------ derivatives

export function widthsFor(sourceWidth: number): number[] {
  const w: number[] = (DERIVATIVE_WIDTHS as readonly number[]).filter((x) => x <= sourceWidth);
  const max = w[w.length - 1] ?? 0;
  if (sourceWidth > max) w.push(sourceWidth); // largest size = the original width, never upscaled
  return [...new Set(w)];
}
async function encode(buf: Buffer, width: number, format: "webp" | "avif") {
  const img = sharp(buf, { limitInputPixels: LIMITS.pixels }).rotate().resize({ width, fit: "inside", withoutEnlargement: true }).toColourspace("srgb").withIccProfile("srgb");
  const out = format === "webp" ? await img.webp(ENCODERS.webp).toBuffer({ resolveWithObject: true }) : await img.avif(ENCODERS.avif).toBuffer({ resolveWithObject: true });
  return { data: out.data, width: out.info.width, height: out.info.height };
}

// ------------------------------------------------------------------ run

export async function runClientCatalog(opts: RunOptions): Promise<RunReport> {
  const issues: Issue[] = [];
  const report: RunReport = {
    ok: false, mode: opts.mode, unchanged: false, version: null, issues,
    source: { files: 0, uniqueContents: 0, fingerprint: "", newFiles: [], changedFiles: [], missingFiles: [], unassigned: [] },
    photos: { unique: 0, inGalleries: 0, samePhotoDuplicates: 0, byteIdenticalCopies: 0, editedCopies: 0 },
    originals: { copied: 0, alreadyInVault: 0 },
    derivatives: { total: 0, generated: 0, reused: 0, webp: 0, avif: 0 },
    products: 0, diff: null, nearDuplicateCandidates: [],
  };
  const fail = (field: string, message: string) => (issues.push({ severity: "error", field, message }), report);
  const vault = path.resolve(opts.vault);
  const vp = vaultProblem(vault, opts.source);
  if (vp) return fail("(vault)", vp);

  // 1. reviewed config
  const cbuf = existsSync(opts.config) ? readCapped(opts.config, LIMITS.configBytes) : null;
  if (!cbuf) return fail("(config)", "Config file missing, unreadable or too large.");
  let raw: unknown;
  try {
    raw = JSON.parse(cbuf.toString("utf8"));
  } catch (e) {
    return fail("(config)", `Invalid JSON: ${(e as Error).message}`);
  }
  const v = validateConfig(raw);
  issues.push(...v.issues);
  if (!v.config) return report;
  const config: Config = v.config;

  // 2. source scan + change detection against provenance
  const files = await scanSource(opts.source, issues);
  const byName = new Map(files.map((f) => [f.name, f]));
  report.source.files = files.length;
  report.source.uniqueContents = new Set(files.map((f) => f.sha256)).size;
  report.source.fingerprint = sha(files.map((f) => `${f.name}:${f.sha256}`).join("\n"));
  type Prov = { files: Record<string, { sha256: string; bytes: number; mtime: string; firstSeen: string; lastSeen: string; history: { sha256: string; seenAt: string }[] }> };
  const prov: Prov = readJson<Prov>(path.join(vault, "provenance.json")) ?? { files: {} };
  const referenced = new Set(config.products.flatMap((p) => [...p.gallery.map((g) => g.file), ...(p.excluded ?? []).map((x) => x.file)]));
  for (const [name, rec] of Object.entries(prov.files)) {
    const now = byName.get(name);
    if (!now) {
      report.source.missingFiles.push(name);
      issues.push({ severity: referenced.has(name) ? "error" : "warning", field: name, message: "Previously recorded source file is missing (the vault still holds its original)." });
    } else if (now.sha256 !== rec.sha256) {
      report.source.changedFiles.push(name);
      issues.push({ severity: opts.acceptSourceChanges ? "warning" : "error", field: name, message: `Source file changed since it was recorded (${rec.sha256.slice(0, 12)} -> ${now.sha256.slice(0, 12)}).${opts.acceptSourceChanges ? " Accepted." : " Review it, then re-run with --accept-source-changes."}` });
    }
  }
  for (const f of files) if (!prov.files[f.name]) report.source.newFiles.push(f.name);

  // 3. config <-> source checks
  for (const name of referenced) {
    const f = byName.get(name);
    if (!f) issues.push({ severity: "error", field: name, message: "Referenced by the config but not found in the source folder." });
    else if (f.decodeError) issues.push({ severity: "error", field: name, message: `Image is damaged and cannot be decoded (${f.decodeError}).` });
  }
  for (const f of files) {
    if (!referenced.has(f.name)) {
      report.source.unassigned.push(f.name);
      issues.push({ severity: "warning", field: f.name, message: f.decodeError ? `Unassigned and damaged (${f.decodeError}).` : "Not assigned to any product (left out of the manifest)." });
    }
  }
  const galleryFiles = new Set(config.products.flatMap((p) => p.gallery.map((g) => g.file)));
  for (const [a, b] of config.duplicates.byteIdentical) {
    const fa = byName.get(a), fb = byName.get(b);
    if (!fa || !fb) issues.push({ severity: "error", field: `${a} / ${b}`, message: "Declared byte-identical pair: file missing." });
    else if (fa.sha256 !== fb.sha256) issues.push({ severity: "error", field: `${a} / ${b}`, message: "Declared byte-identical, but the checksums differ." });
    if (galleryFiles.has(b)) issues.push({ severity: "error", field: b, message: "A byte-identical copy must not be shown in a gallery." });
  }
  const samePhotoOf = new Map<string, string>();
  for (const [a, b] of config.duplicates.samePhoto) {
    const fa = byName.get(a), fb = byName.get(b);
    if (!fa || !fb) {
      issues.push({ severity: "error", field: `${a} / ${b}`, message: "Declared same-photo pair: file missing." });
      continue;
    }
    const d = await maxBlockDiff(readCapped(fa.abs, LIMITS.fileBytes)!, readCapped(fb.abs, LIMITS.fileBytes)!);
    if (d > SAME_PHOTO_MAX_BLOCK_DIFF) issues.push({ severity: "error", field: `${a} / ${b}`, message: `Declared the same photograph, but they differ (${Number.isFinite(d) ? `local difference ${d.toFixed(1)} > ${SAME_PHOTO_MAX_BLOCK_DIFF}` : "different dimensions"}). Treat as an edited copy instead.` });
    if (galleryFiles.has(b)) issues.push({ severity: "error", field: b, message: "A re-saved duplicate must not be shown in a gallery." });
    samePhotoOf.set(b, a);
  }
  const editedOf = new Map<string, string>();
  for (const [a, b] of config.duplicates.editedCopies) {
    const fa = byName.get(a), fb = byName.get(b);
    if (!fa || !fb) issues.push({ severity: "error", field: `${a} / ${b}`, message: "Declared edited-copy pair: file missing." });
    else if (fa.sha256 === fb.sha256) issues.push({ severity: "error", field: `${a} / ${b}`, message: "Declared an edited copy, but the files are byte-identical." });
    editedOf.set(b, a);
  }
  // Undeclared look-alikes are REPORTED for review, never merged automatically.
  const declared = new Set([...config.duplicates.byteIdentical, ...config.duplicates.samePhoto, ...config.duplicates.editedCopies].map(([a, b]) => [a, b].sort().join("|")));
  for (let i = 0; i < files.length; i++) for (let j = i + 1; j < files.length; j++) {
    const a = files[i]!, b = files[j]!;
    if (!a.dhash || !b.dhash || a.sha256 === b.sha256) continue;
    const dist = hamming(a.dhash, b.dhash);
    if (dist <= 6 && !declared.has([a.name, b.name].sort().join("|"))) report.nearDuplicateCandidates.push({ a: a.name, b: b.name, distance: dist });
  }
  if (report.nearDuplicateCandidates.length) issues.push({ severity: "warning", field: "(duplicates)", message: `${report.nearDuplicateCandidates.length} undeclared look-alike pair(s) - review; nothing was merged.` });
  if (issues.some((i) => i.severity === "error")) return report;

  // 4. photos (one per unique content)
  const roleOf = new Map<string, Role>();
  for (const p of config.products) {
    for (const g of p.gallery) roleOf.set(g.file, g.role);
    for (const x of p.excluded ?? []) roleOf.set(x.file, p.gallery.find((g) => g.file === samePhotoOf.get(x.file))?.role ?? p.gallery[0]!.role);
  }
  const prev = readManifest(vault);
  const prevPhotos = new Map((prev?.photos ?? []).map((ph) => [ph.id, ph]));
  const photos = new Map<string, ManifestPhoto>();
  for (const f of files.filter((x) => referenced.has(x.name))) {
    const id = photoIdOf(f.sha256);
    const existing = photos.get(id);
    if (existing) {
      existing.sourceFiles.push(f.name);
      continue;
    }
    const ext = path.extname(f.name).toLowerCase();
    photos.set(id, {
      id, sha256: f.sha256, sourceFiles: [f.name], original: `originals/${f.sha256.slice(0, 2)}/${f.sha256}${ext}`,
      width: f.width, height: f.height, aspect: +(f.width / f.height).toFixed(4), role: roleOf.get(f.name)!, derivatives: [],
    });
  }
  for (const [dup, orig] of samePhotoOf) photos.get(photoIdOf(byName.get(dup)!.sha256))!.duplicateOf = photoIdOf(byName.get(orig)!.sha256);
  for (const [copy, orig] of editedOf) photos.get(photoIdOf(byName.get(copy)!.sha256))!.editedCopyOf = photoIdOf(byName.get(orig)!.sha256);
  const photoOfFile = (name: string) => photoIdOf(byName.get(name)!.sha256);
  const galleryPhotoIds = new Set([...galleryFiles].map(photoOfFile));
  report.photos = {
    unique: photos.size,
    inGalleries: galleryPhotoIds.size,
    samePhotoDuplicates: samePhotoOf.size,
    byteIdenticalCopies: config.duplicates.byteIdentical.length,
    editedCopies: editedOf.size,
  };

  // 5. derivatives: reuse when the previous manifest has them for the same photo + spec and files verify
  const sameSpec = prev?.derivativeSpec === DERIVATIVE_SPEC;
  const toEncode: ManifestPhoto[] = [];
  for (const ph of photos.values()) {
    if (!galleryPhotoIds.has(ph.id)) continue;
    const old = sameSpec ? prevPhotos.get(ph.id) : undefined;
    const ok = old && old.derivatives.length && old.derivatives.every((d) => existsSync(path.join(vault, d.file)) && sha(readFileSync(path.join(vault, d.file))) === d.sha256);
    if (ok) {
      ph.derivatives = old!.derivatives;
      report.derivatives.reused += old!.derivatives.length;
    } else toEncode.push(ph);
  }
  const planned = toEncode.reduce((n, ph) => n + widthsFor(ph.width).length * 2, 0);
  if (opts.mode === "apply") {
    await pool(toEncode, opts.concurrency ?? 3, async (ph) => {
      const src = readCapped(byName.get(ph.sourceFiles[0]!)!.abs, LIMITS.fileBytes)!;
      if (sha(src) !== ph.sha256) throw new Error(`${ph.sourceFiles[0]} changed during the run`);
      const ds: Derivative[] = [];
      for (const w of widthsFor(ph.width)) {
        for (const format of ["webp", "avif"] as const) {
          const e = await encode(src, w, format);
          const h = sha(e.data);
          const rel = `derivatives/${ph.id}/w${e.width}-${h.slice(0, 10)}.${format}`;
          const abs = path.join(vault, rel);
          if (!existsSync(abs) || sha(readFileSync(abs)) !== h) writeAtomic(abs, e.data);
          ds.push({ format, width: e.width, height: e.height, file: rel, sha256: h, bytes: e.data.length });
        }
      }
      ph.derivatives = ds;
      report.derivatives.generated += ds.length;
    });
  } else report.derivatives.generated = planned;
  const allDs = [...photos.values()].flatMap((p) => p.derivatives);
  report.derivatives.total = opts.mode === "apply" ? allDs.length : report.derivatives.reused + planned;
  report.derivatives.webp = allDs.filter((d) => d.format === "webp").length;
  report.derivatives.avif = allDs.filter((d) => d.format === "avif").length;

  // 6. products
  const products: ManifestProduct[] = config.products.map((p) => ({
    id: p.id,
    category: p.category,
    title: { value: p.title, status: p.status.specifications === "client-confirmed" ? "client-confirmed" : "provisional" },
    description: { value: p.description ?? null, status: p.status.specifications === "client-confirmed" ? "client-confirmed" : "provisional" },
    classification: p.classification,
    personalisation: { visible: p.personalisation ?? null, status: p.status.specifications === "client-confirmed" ? "client-confirmed" : "unconfirmed" },
    confidence: p.confidence,
    reviewNotes: p.reviewNotes ?? null,
    primaryPhoto: photoOfFile(p.gallery[0]!.file),
    gallery: p.gallery.map((g, i) => ({ photo: photoOfFile(g.file), role: g.role, order: i })),
    excluded: p.excluded ?? [],
    missing: missingFor(p),
    status: p.status,
    firstBatch: !!p.firstBatch,
    retired: !!p.retired,
  }));
  report.products = products.length;
  // Stable identity: a product id seen before may be retired, never dropped.
  for (const old of prev?.products ?? []) {
    if (!products.some((p) => p.id === old.id)) issues.push({ severity: "error", field: old.id, message: "Product id disappeared from the config. IDs are permanent: mark it `retired: true` instead." });
  }
  if (issues.some((i) => i.severity === "error")) return report;

  const body = {
    sourceLabel: config.sourceLabel,
    sourceFingerprint: report.source.fingerprint,
    configFingerprint: sha(JSON.stringify(config)),
    derivativeSpec: DERIVATIVE_SPEC,
    photos: [...photos.values()].sort((a, b) => a.id.localeCompare(b.id)),
    products,
  };
  const comparable = (m: Omit<Manifest, "schema" | "schemaVersion" | "version" | "createdAt">) => JSON.stringify(m);
  const prevBody = prev ? (({ schema, schemaVersion, version, createdAt, ...rest }) => rest)(prev) : null;
  const old = new Map((prev?.products ?? []).map((p) => [p.id, p]));
  report.diff = {
    added: products.filter((p) => !old.has(p.id)).map((p) => p.id),
    retired: products.filter((p) => p.retired && !old.get(p.id)?.retired).map((p) => p.id),
    titleChanged: products.filter((p) => old.has(p.id) && old.get(p.id)!.title.value !== p.title.value).map((p) => p.id),
    galleryChanged: products.filter((p) => old.has(p.id) && JSON.stringify(old.get(p.id)!.gallery) !== JSON.stringify(p.gallery)).map((p) => p.id),
    statusChanged: products.filter((p) => old.has(p.id) && JSON.stringify(old.get(p.id)!.status) !== JSON.stringify(p.status)).map((p) => p.id),
    photosAdded: body.photos.filter((p) => !prevPhotos.has(p.id)).map((p) => p.id),
    photosRemoved: [...prevPhotos.keys()].filter((id) => !photos.has(id)),
  };
  report.unchanged = !!prevBody && comparable(prevBody) === comparable(body);
  report.ok = true;
  if (opts.mode === "plan") return report;

  // 7. apply: marker, originals (exact copies), provenance, manifest version, pointer
  mkdirSync(vault, { recursive: true });
  if (!existsSync(path.join(vault, VAULT_MARKER))) writeAtomic(path.join(vault, VAULT_MARKER), "THEGEMSUTRA private client asset vault. Never commit or publish.\n");
  for (const f of files) {
    const dest = path.join(vault, "originals", f.sha256.slice(0, 2), `${f.sha256}${path.extname(f.name).toLowerCase()}`);
    if (existsSync(dest) && sha(readFileSync(dest)) === f.sha256) {
      report.originals.alreadyInVault++;
      continue;
    }
    mkdirSync(path.dirname(dest), { recursive: true });
    copyFileSync(f.abs, dest, constants.COPYFILE_FICLONE); // byte-for-byte (EXIF/ICC untouched)
    if (sha(readFileSync(dest)) !== f.sha256) throw new Error(`Copy of ${f.name} does not match its checksum`);
    report.originals.copied++;
  }
  const seenAt = (opts.now ?? new Date()).toISOString();
  let provDirty = false;
  for (const f of files) {
    const r = prov.files[f.name];
    if (!r) {
      prov.files[f.name] = { sha256: f.sha256, bytes: f.bytes, mtime: f.mtime, firstSeen: seenAt, lastSeen: seenAt, history: [{ sha256: f.sha256, seenAt }] };
      provDirty = true;
    } else if (r.sha256 !== f.sha256) {
      r.history.push({ sha256: f.sha256, seenAt });
      Object.assign(r, { sha256: f.sha256, bytes: f.bytes, mtime: f.mtime, lastSeen: seenAt });
      provDirty = true;
    }
  }
  if (provDirty) writeAtomic(path.join(vault, "provenance.json"), JSON.stringify({ schema: "thegemsutra.client-provenance", sourceLabel: config.sourceLabel, ...prov }, null, 1));
  if (!existsSync(path.join(vault, "medusa-map.json"))) {
    writeAtomic(path.join(vault, "medusa-map.json"), JSON.stringify({ schema: "thegemsutra.client-medusa-map", note: "Stable GS product id -> Medusa product id. Filled only by a future, approved import.", entries: {} }, null, 2));
  }
  if (report.unchanged && prev) {
    report.version = prev.version;
    issues.push({ severity: "info", field: "(manifest)", message: `No changes; version ${prev.version} stays active.` });
    return report;
  }
  const n = (listVersions(vault).map((x) => Number(x.slice(1))).sort((a, b) => b - a)[0] ?? 0) + 1;
  const manifest: Manifest = { schema: MANIFEST_SCHEMA, schemaVersion: 1, version: `v${String(n).padStart(4, "0")}`, createdAt: seenAt, ...body };
  writeAtomic(path.join(vault, "manifests", `${manifest.version}.json`), JSON.stringify(manifest, null, 1));
  writeAtomic(path.join(vault, "reports", `${manifest.version}.json`), JSON.stringify({ ...report, version: manifest.version }, null, 1));
  writeAtomic(path.join(vault, "config", "history", `${manifest.version}.json`), cbuf); // exact config behind this version
  activateVersion(vault, manifest.version);
  report.version = manifest.version;
  return report;
}
