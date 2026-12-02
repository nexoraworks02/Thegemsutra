#!/usr/bin/env node
/**
 * Build the CLIENT REVIEW catalog snapshot (local machine only).
 *
 *   node scripts/review-snapshot.mjs                 snapshot only -> apps/storefront/review-data/catalog.json
 *   node scripts/review-snapshot.mjs --with-images   also copy the authorised WebP derivatives into
 *                                                    apps/storefront/public/review-assets/ (git-ignored)
 *   node scripts/review-snapshot.mjs --rings         also pre-render the 3 ring designs (default options) from the
 *                                                    local image service into public/review-assets/rings/
 *
 * Products = the reviewed standard products listed in scripts/m2test-client-products.json; titles, categories
 * and photos come from the ACTIVE client manifest in the private vault (CLIENT_CATALOG_DIR). The snapshot
 * holds provisional titles, categories and photo ids only - no prices, stock, paths or client file names.
 * Both output folders are git-ignored. Prints the REVIEW_CATALOG_B64 size for a Vercel environment variable.
 */
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SF = path.join(ROOT, "apps", "storefront");
const args = new Set(process.argv.slice(2));
const parseEnv = (f) => Object.fromEntries(readFileSync(f, "utf8").split(/\r?\n/).filter((l) => /^[A-Z_]+=/.test(l)).map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1).trim()]));
const imageEnv = path.join(ROOT, "services", "image", ".env");
const vault = (process.env.CLIENT_CATALOG_DIR || (existsSync(imageEnv) ? parseEnv(imageEnv).CLIENT_CATALOG_DIR : "") || "").trim();
if (!vault || !existsSync(path.join(vault, ".thegemsutra-client-vault"))) throw new Error("Client asset vault not found (set CLIENT_CATALOG_DIR).");
const rel = path.relative(ROOT, path.resolve(vault));
if (!(rel.startsWith("..") || path.isAbsolute(rel))) throw new Error("Vault must be outside the repository.");
const { version } = JSON.parse(readFileSync(path.join(vault, "current.json"), "utf8"));
const manifest = JSON.parse(readFileSync(path.join(vault, "manifests", `${version}.json`), "utf8"));
const spec = JSON.parse(readFileSync(path.join(ROOT, "scripts", "m2test-client-products.json"), "utf8"));

const products = [];
const copies = [];
for (const s of spec.products) {
  const m = manifest.products.find((p) => p.id === s.gs_id);
  if (!m || m.retired || m.classification !== "standard") throw new Error(`${s.gs_id}: not an eligible standard product in the manifest`);
  if (JSON.stringify(m.gallery.map((g) => g.photo)) !== JSON.stringify(s.pinned_gallery)) throw new Error(`${s.gs_id}: manifest gallery differs from the pinned photos`);
  const photos = m.gallery.map((g) => {
    const ph = manifest.photos.find((x) => x.id === g.photo);
    const webp = ph.derivatives.filter((d) => d.format === "webp").sort((a, b) => a.width - b.width);
    const full = [...webp].reverse().find((d) => d.width <= 1200) ?? webp[0];
    const thumb = [...webp].reverse().find((d) => d.width <= 800) ?? webp[0];
    copies.push(full, thumb);
    return { id: ph.id, role: g.role, width: ph.width, height: ph.height, full: path.basename(full.file), thumb: path.basename(thumb.file) };
  });
  products.push({ handle: s.gs_id.toLowerCase(), gsId: s.gs_id, title: m.title.value, category: spec.categories[m.category], photos });
}

const DESIGNS = [
  { styleCode: "JS0001", slug: "twin-hearts-birthstone-ring", name: "Twin Hearts Birthstone Ring" },
  { styleCode: "JS0002", slug: "family-birthstone-band", name: "Family Birthstone Band" },
  { styleCode: "JS0003", slug: "infinity-love-ring", name: "Infinity Love Ring" },
];
const assets = path.join(SF, "public", "review-assets");
const personalisedDesigns = [];
for (const d of DESIGNS) {
  let image = null;
  if (args.has("--rings")) {
    const r = await fetch(`http://localhost:4100/img/${d.styleCode}/${d.slug}.webp?w=800`);
    if (!r.ok) console.log(`  ring sample ${d.styleCode}: not rendered (HTTP ${r.status}) - shown without a picture`);
    else {
      mkdirSync(path.join(assets, "rings"), { recursive: true });
      writeFileSync(path.join(assets, "rings", `${d.styleCode}.webp`), Buffer.from(await r.arrayBuffer()));
      image = `${d.styleCode}.webp`;
    }
  } else if (existsSync(path.join(assets, "rings", `${d.styleCode}.webp`))) image = `${d.styleCode}.webp`;
  personalisedDesigns.push({ styleCode: d.styleCode, name: d.name, image });
}

const catalog = { schema: "thegemsutra.review-catalog", version: 1, generatedAt: new Date().toISOString(), products, personalisedDesigns };
const text = JSON.stringify(catalog);
if (/[A-Za-z]:[\\/]|\/Users\/|Downloads|\.jpe?g|"price"|"stock"/i.test(text)) throw new Error("snapshot would contain a path, client file name or price - refusing");
mkdirSync(path.join(SF, "review-data"), { recursive: true });
writeFileSync(path.join(SF, "review-data", "catalog.json"), JSON.stringify(catalog, null, 1));

if (args.has("--with-images")) {
  let n = 0;
  for (const d of copies) {
    const [, photo, file] = d.file.split("/");
    const dest = path.join(assets, photo, file);
    mkdirSync(path.dirname(dest), { recursive: true });
    copyFileSync(path.join(vault, d.file), dest);
    n++;
  }
  console.log(`copied ${new Set(copies.map((c) => c.file)).size} derivative files (${n} copies) into apps/storefront/public/review-assets (git-ignored)`);
}
const b64 = Buffer.from(text).toString("base64");
console.log(`snapshot: ${products.length} products, ${products.reduce((n, p) => n + p.photos.length, 0)} photos, ${personalisedDesigns.filter((d) => d.image).length} ring samples`);
console.log(`apps/storefront/review-data/catalog.json written (git-ignored); REVIEW_CATALOG_B64 would be ${b64.length} characters`);
if (args.has("--print-b64")) console.log(`REVIEW_CATALOG_B64=${b64}`);
