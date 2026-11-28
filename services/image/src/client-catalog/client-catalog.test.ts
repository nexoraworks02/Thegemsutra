import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import sharp from "sharp";
import { afterAll, describe, expect, it } from "vitest";
import { activateVersion, currentVersion, listVersions, readManifest, rollback, runClientCatalog, widthsFor, VAULT_MARKER } from "./pipeline";
import { validateConfig, type Config, type ConfigProduct } from "./schema";

/*
 * SYNTHETIC FIXTURES ONLY: generated shapes in a temp folder. No client photographs are used here.
 * Titles and IDs are test values.
 */
const roots: string[] = [];
afterAll(() => roots.forEach((d) => rmSync(d, { recursive: true, force: true })));
const sha = (b: Buffer) => createHash("sha256").update(b).digest("hex");

async function shape(file: string, colour: string, w: number, h: number, extra = "") {
  const svg = `<svg width="${w}" height="${h}" xmlns="http://www.w3.org/2000/svg"><rect width="100%" height="100%" fill="#f7f4ef"/><circle cx="${w / 2}" cy="${h / 2}" r="${Math.min(w, h) / 4}" fill="${colour}"/><rect x="${w / 10}" y="${h / 10}" width="${w / 8}" height="${h / 6}" fill="#333"/>${extra}</svg>`;
  await sharp(Buffer.from(svg)).jpeg({ quality: 85 }).toFile(file);
}
const status = (): ConfigProduct["status"] => ({ grouping: "visually-reviewed", identity: "unconfirmed", specifications: "unconfirmed", publication: "not-approved" });

async function fixture() {
  const root = mkdtempSync(path.join(tmpdir(), "gs-client-"));
  roots.push(root);
  const src = path.join(root, "source");
  mkdirSync(src);
  await shape(path.join(src, "1001.jpg"), "#c9a227", 900, 1200); // product shot (portrait)
  await shape(path.join(src, "1002.jpg"), "#8a5a44", 1080, 1080); // model shot
  await shape(path.join(src, "2001.jpg"), "#3355aa", 1700, 1100); // larger than 1600 -> 5 sizes
  copyFileSync(path.join(src, "2001.jpg"), path.join(src, "2001 (1).jpg")); // byte-identical copy
  await shape(path.join(src, "3001.jpg"), "#aa3355", 800, 800);
  await sharp(readFileSync(path.join(src, "3001.jpg"))).jpeg({ quality: 97 }).toFile(path.join(src, "3002.jpg")); // re-saved
  await shape(path.join(src, "4001.jpg"), "#22aa77", 600, 900);
  await shape(path.join(src, "4002.jpg"), "#22aa77", 600, 900, `<circle cx="300" cy="450" r="40" fill="#fff"/>`); // edited copy (possible variant)
  await shape(path.join(src, "5001.jpg"), "#777777", 300, 200); // small: no upscale
  writeFileSync(path.join(src, "notes.txt"), "not an image");
  const config: Config = {
    schema: "thegemsutra.client-catalog-config",
    schemaVersion: 1,
    sourceLabel: "synthetic test photos",
    duplicates: { byteIdentical: [["2001.jpg", "2001 (1).jpg"]], samePhoto: [["3001.jpg", "3002.jpg"]], editedCopies: [["4001.jpg", "4002.jpg", "white dot added"]] },
    products: [
      { id: "GS-EAR-001", category: "earrings", title: "Test drop earrings", classification: "standard", confidence: "high", firstBatch: true, gallery: [{ file: "1001.jpg", role: "product-shot" }, { file: "1002.jpg", role: "model-shot" }], status: status() },
      { id: "GS-NCK-001", category: "necklaces", title: "Test pendant", classification: "standard", confidence: "single", gallery: [{ file: "2001.jpg", role: "product-shot" }], excluded: [{ file: "2001 (1).jpg", reason: "byte-identical copy" }], status: status() },
      { id: "GS-RNG-001", category: "rings", title: "Test band", classification: "uncertain", confidence: "medium", gallery: [{ file: "3001.jpg", role: "model-shot" }], excluded: [{ file: "3002.jpg", reason: "same photo re-saved" }], status: status() },
      { id: "GS-BRC-001", category: "bracelets", title: "Test letter bracelet", classification: "potentially-personalised", personalisation: "a letter is visible", confidence: "review", gallery: [{ file: "4001.jpg", role: "product-shot" }, { file: "4002.jpg", role: "product-shot" }], status: { ...status(), grouping: "needs-review" } },
      { id: "GS-ACC-001", category: "cufflinks", title: "Test cufflinks", classification: "standard", confidence: "single", gallery: [{ file: "5001.jpg", role: "studio-render" }], status: status() },
    ],
  };
  const vault = path.join(root, "vault");
  const configFile = path.join(root, "grouping.json");
  writeFileSync(configFile, JSON.stringify(config, null, 2));
  return { root, src, vault, config, configFile };
}
const writeConfig = (file: string, c: Config) => writeFileSync(file, JSON.stringify(c, null, 2));
const tree = (dir: string): Record<string, string> => {
  const out: Record<string, string> = {};
  const walk = (d: string) => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else out[path.relative(dir, p)] = `${statSync(p).mtimeMs}:${sha(readFileSync(p))}`;
    }
  };
  if (existsSync(dir)) walk(dir);
  return out;
};
const errors = (r: { issues: { severity: string; message: string }[] }) => r.issues.filter((i) => i.severity === "error").map((i) => i.message).join("\n");

describe("client catalog pipeline (synthetic photos)", () => {
  let F: Awaited<ReturnType<typeof fixture>>;
  let sourceBefore: Record<string, string>;

  it("plan is a dry run and writes nothing", async () => {
    F = await fixture();
    sourceBefore = tree(F.src);
    const r = await runClientCatalog({ source: F.src, vault: F.vault, config: F.configFile, mode: "plan" });
    expect(errors(r)).toBe("");
    expect(r.ok).toBe(true);
    expect(r.products).toBe(5);
    expect(r.derivatives.generated).toBeGreaterThan(0);
    expect(existsSync(F.vault)).toBe(false);
  }, 120_000);

  it("apply preserves every source file and copies exact originals into the vault", async () => {
    const r = await runClientCatalog({ source: F.src, vault: F.vault, config: F.configFile, mode: "apply" });
    expect(errors(r)).toBe("");
    expect(r.version).toBe("v0001");
    expect(tree(F.src)).toEqual(sourceBefore); // source untouched (bytes and mtimes)
    expect(existsSync(path.join(F.vault, VAULT_MARKER))).toBe(true);
    // 9 image files, 8 unique contents (one byte-identical copy); notes.txt ignored
    expect(r.source.files).toBe(9);
    expect(r.source.uniqueContents).toBe(8);
    expect(r.originals.copied).toBe(8); // the byte-identical copy is stored once
    expect(r.originals.alreadyInVault).toBe(1);
    const prov = JSON.parse(readFileSync(path.join(F.vault, "provenance.json"), "utf8"));
    expect(Object.keys(prov.files).sort()).toEqual(readdirSync(F.src).filter((f) => f.endsWith(".jpg")).sort());
    for (const [name, rec] of Object.entries<{ sha256: string }>(prov.files)) {
      const orig = path.join(F.vault, "originals", rec.sha256.slice(0, 2), `${rec.sha256}.jpg`);
      expect(readFileSync(orig).equals(readFileSync(path.join(F.src, name)))).toBe(true); // byte-for-byte, EXIF untouched
    }
    expect(JSON.stringify(prov)).not.toContain(F.root); // no absolute paths recorded
    expect(readFileSync(path.join(F.vault, "manifests", "v0001.json"), "utf8")).not.toContain(F.root);
  }, 180_000);

  it("handles duplicates without merging distinct photos", () => {
    const m = readManifest(F.vault)!;
    expect(m.photos).toHaveLength(8);
    const byFile = (f: string) => m.photos.find((p) => p.sourceFiles.includes(f))!;
    expect(byFile("2001.jpg").sourceFiles).toEqual(["2001 (1).jpg", "2001.jpg"]); // byte-identical -> one photo, both names
    expect(byFile("3002.jpg").duplicateOf).toBe(byFile("3001.jpg").id);
    expect(byFile("3002.jpg").derivatives).toHaveLength(0); // never shown
    expect(byFile("4002.jpg").editedCopyOf).toBe(byFile("4001.jpg").id);
    expect(byFile("4002.jpg").id).not.toBe(byFile("4001.jpg").id); // kept separate
    const brc = m.products.find((p) => p.id === "GS-BRC-001")!;
    expect(brc.gallery.map((g) => g.photo)).toEqual([byFile("4001.jpg").id, byFile("4002.jpg").id]);
  });

  it("maps products to photos in gallery order with the first photo as primary", () => {
    const m = readManifest(F.vault)!;
    const ear = m.products.find((p) => p.id === "GS-EAR-001")!;
    const id = (f: string) => m.photos.find((p) => p.sourceFiles.includes(f))!.id;
    expect(ear.primaryPhoto).toBe(id("1001.jpg"));
    expect(ear.gallery).toEqual([{ photo: id("1001.jpg"), role: "product-shot", order: 0 }, { photo: id("1002.jpg"), role: "model-shot", order: 1 }]);
    expect(ear.firstBatch).toBe(true);
  });

  it("generates WebP + AVIF derivatives that keep the aspect ratio and never upscale", async () => {
    const m = readManifest(F.vault)!;
    for (const ph of m.photos.filter((p) => !p.duplicateOf)) {
      expect(ph.derivatives.length).toBe(widthsFor(ph.width).length * 2);
      for (const d of ph.derivatives) {
        const buf = readFileSync(path.join(F.vault, d.file));
        expect(sha(buf)).toBe(d.sha256);
        expect(d.file).toContain(d.sha256.slice(0, 10)); // content-hashed name
        const meta = await sharp(buf).metadata();
        expect(meta.format).toBe(d.format === "webp" ? "webp" : "heif");
        expect(meta.width).toBe(d.width);
        expect(d.width).toBeLessThanOrEqual(ph.width);
        expect(Math.abs(d.height - (d.width * ph.height) / ph.width)).toBeLessThanOrEqual(1);
      }
    }
    const big = m.photos.find((p) => p.sourceFiles.includes("2001.jpg"))!;
    expect([...new Set(big.derivatives.map((d) => d.width))]).toEqual([400, 800, 1200, 1600, 1700]);
    const small = m.photos.find((p) => p.sourceFiles.includes("5001.jpg"))!;
    expect([...new Set(small.derivatives.map((d) => d.width))]).toEqual([300]);
  });

  it("repeat runs are deterministic and write nothing", async () => {
    const before = tree(F.vault);
    const r = await runClientCatalog({ source: F.src, vault: F.vault, config: F.configFile, mode: "apply" });
    expect(r.ok).toBe(true);
    expect(r.unchanged).toBe(true);
    expect(r.version).toBe("v0001");
    expect(r.derivatives.generated).toBe(0);
    expect(tree(F.vault)).toEqual(before);
    // a fresh vault built from the same inputs produces byte-identical derivatives
    const v2 = path.join(F.root, "vault-b");
    await runClientCatalog({ source: F.src, vault: v2, config: F.configFile, mode: "apply" });
    const a = readManifest(F.vault)!, b = readManifest(v2)!;
    expect(b.photos.flatMap((p) => p.derivatives.map((d) => d.sha256))).toEqual(a.photos.flatMap((p) => p.derivatives.map((d) => d.sha256)));
  }, 180_000);

  it("reorders a gallery as a new version without losing identity, and rolls back", async () => {
    const c: Config = JSON.parse(readFileSync(F.configFile, "utf8"));
    const ear = c.products.find((p) => p.id === "GS-EAR-001")!;
    ear.gallery.reverse();
    ear.title = "Test drop earrings (renamed)";
    writeConfig(F.configFile, c);
    const r = await runClientCatalog({ source: F.src, vault: F.vault, config: F.configFile, mode: "apply" });
    expect(errors(r)).toBe("");
    expect(r.version).toBe("v0002");
    expect(r.diff!.galleryChanged).toEqual(["GS-EAR-001"]);
    expect(r.diff!.titleChanged).toEqual(["GS-EAR-001"]);
    expect(r.derivatives.generated).toBe(0); // same photos, reused
    const m2 = readManifest(F.vault)!;
    expect(m2.products.find((p) => p.id === "GS-EAR-001")!.gallery[0]!.role).toBe("model-shot");
    expect(rollback(F.vault)).toBe("v0001");
    expect(currentVersion(F.vault)).toBe("v0001");
    expect(readManifest(F.vault)!.products.find((p) => p.id === "GS-EAR-001")!.gallery[0]!.role).toBe("product-shot");
    activateVersion(F.vault, "v0002");
    expect(currentVersion(F.vault)).toBe("v0002");
    expect(() => activateVersion(F.vault, "v0099")).toThrow();
    expect(listVersions(F.vault)).toEqual(["v0001", "v0002"]);
  }, 120_000);

  it("adds a new photo to an existing product without duplicating anything", async () => {
    await shape(path.join(F.src, "1003.jpg"), "#c9a227", 900, 1200, `<rect x="10" y="10" width="50" height="50" fill="#f00"/>`);
    const c: Config = JSON.parse(readFileSync(F.configFile, "utf8"));
    c.products.find((p) => p.id === "GS-EAR-001")!.gallery.push({ file: "1003.jpg", role: "product-shot" });
    writeConfig(F.configFile, c);
    const r = await runClientCatalog({ source: F.src, vault: F.vault, config: F.configFile, mode: "apply" });
    expect(errors(r)).toBe("");
    expect(r.source.newFiles).toEqual(["1003.jpg"]);
    expect(r.diff!.photosAdded).toHaveLength(1);
    expect(r.originals.copied).toBe(1);
    const m = readManifest(F.vault)!;
    expect(m.products.filter((p) => p.id === "GS-EAR-001")).toHaveLength(1);
    expect(m.products.find((p) => p.id === "GS-EAR-001")!.gallery).toHaveLength(3);
  }, 120_000);

  it("detects a changed source file and stops until accepted", async () => {
    await shape(path.join(F.src, "5001.jpg"), "#000000", 300, 200);
    const r = await runClientCatalog({ source: F.src, vault: F.vault, config: F.configFile, mode: "apply" });
    expect(r.ok).toBe(false);
    expect(r.source.changedFiles).toEqual(["5001.jpg"]);
    expect(errors(r)).toMatch(/changed since it was recorded/);
    const ok = await runClientCatalog({ source: F.src, vault: F.vault, config: F.configFile, mode: "apply", acceptSourceChanges: true });
    expect(errors(ok)).toBe("");
    const prov = JSON.parse(readFileSync(path.join(F.vault, "provenance.json"), "utf8"));
    expect(prov.files["5001.jpg"].history).toHaveLength(2);
  }, 120_000);

  it("keeps product IDs stable: removing one is refused, retiring is allowed", async () => {
    const c: Config = JSON.parse(readFileSync(F.configFile, "utf8"));
    const without = { ...c, products: c.products.filter((p) => p.id !== "GS-ACC-001") };
    writeConfig(F.configFile, without);
    const r = await runClientCatalog({ source: F.src, vault: F.vault, config: F.configFile, mode: "plan" });
    expect(errors(r)).toMatch(/GS-ACC-001|IDs are permanent/);
    c.products.find((p) => p.id === "GS-ACC-001")!.retired = true;
    writeConfig(F.configFile, c);
    const ok = await runClientCatalog({ source: F.src, vault: F.vault, config: F.configFile, mode: "plan" });
    expect(errors(ok)).toBe("");
    expect(ok.diff!.retired).toEqual(["GS-ACC-001"]);
  }, 120_000);
});

describe("client catalog refusals", () => {
  it("refuses a missing referenced image and writes nothing", async () => {
    const F = await fixture();
    F.config.products[0]!.gallery.push({ file: "9999.jpg", role: "model-shot" });
    writeConfig(F.configFile, F.config);
    const r = await runClientCatalog({ source: F.src, vault: F.vault, config: F.configFile, mode: "apply" });
    expect(r.ok).toBe(false);
    expect(errors(r)).toMatch(/9999\.jpg|not found/);
    expect(existsSync(F.vault)).toBe(false);
  }, 60_000);

  it("rejects a corrupted referenced image; an unreferenced one is only a warning", async () => {
    const F = await fixture();
    const good = readFileSync(path.join(F.src, "1002.jpg"));
    writeFileSync(path.join(F.src, "1002.jpg"), good.subarray(0, Math.floor(good.length / 3)));
    const r = await runClientCatalog({ source: F.src, vault: F.vault, config: F.configFile, mode: "apply" });
    expect(r.ok).toBe(false);
    expect(errors(r)).toMatch(/damaged/);
    expect(existsSync(F.vault)).toBe(false);
    writeFileSync(path.join(F.src, "1002.jpg"), good);
    writeFileSync(path.join(F.src, "7777.jpg"), Buffer.from("not really a jpeg"));
    const ok = await runClientCatalog({ source: F.src, vault: F.vault, config: F.configFile, mode: "plan" });
    expect(errors(ok)).toBe("");
    expect(ok.issues.some((i) => i.field === "7777.jpg" && i.severity === "warning")).toBe(true);
  }, 60_000);

  it("refuses a 'same photo' declaration for photos that actually differ (edited copies are never merged)", async () => {
    const F = await fixture();
    F.config.duplicates.editedCopies = [];
    F.config.duplicates.samePhoto.push(["4001.jpg", "4002.jpg"]);
    F.config.products[3]!.gallery = [{ file: "4001.jpg", role: "product-shot" }];
    F.config.products[3]!.excluded = [{ file: "4002.jpg", reason: "duplicate?" }];
    writeConfig(F.configFile, F.config);
    const r = await runClientCatalog({ source: F.src, vault: F.vault, config: F.configFile, mode: "plan" });
    expect(errors(r)).toMatch(/differ/);
  }, 60_000);

  it("refuses a vault inside a Git repository, inside the source, or an unmarked non-empty folder", async () => {
    const F = await fixture();
    const repo = path.join(F.root, "repo");
    mkdirSync(path.join(repo, ".git"), { recursive: true });
    const inRepo = await runClientCatalog({ source: F.src, vault: path.join(repo, "assets", "vault"), config: F.configFile, mode: "apply" });
    expect(errors(inRepo)).toMatch(/outside any Git repository/);
    expect(existsSync(path.join(repo, "assets"))).toBe(false);
    const inSrc = await runClientCatalog({ source: F.src, vault: path.join(F.src, "vault"), config: F.configFile, mode: "apply" });
    expect(errors(inSrc)).toMatch(/must not contain each other/);
    const other = path.join(F.root, "other");
    mkdirSync(other);
    writeFileSync(path.join(other, "keep.txt"), "x");
    const unmarked = await runClientCatalog({ source: F.src, vault: other, config: F.configFile, mode: "apply" });
    expect(errors(unmarked)).toMatch(/marker/);
  }, 60_000);
});

describe("client catalog status model (no unauthorised publishing)", () => {
  const base = (): Config => ({
    schema: "thegemsutra.client-catalog-config",
    schemaVersion: 1,
    sourceLabel: "label",
    duplicates: { byteIdentical: [], samePhoto: [], editedCopies: [] },
    products: [{ id: "GS-EAR-001", category: "earrings", title: "Test", classification: "standard", confidence: "high", gallery: [{ file: "a.jpg", role: "product-shot" }], status: status() }],
  });
  it("accepts the default provisional, unapproved record", () => {
    expect(validateConfig(base()).config).not.toBeNull();
  });
  it("refuses approval without evidence or without confirmed identity and specifications", () => {
    const c = base();
    c.products[0]!.status.publication = "approved";
    expect(validateConfig(c).config).toBeNull();
    c.products[0]!.status.evidence = { publication: { by: "Client", date: "2026-12-01", reference: "signed sheet" } };
    const v = validateConfig(c);
    expect(v.config).toBeNull();
    expect(v.issues.map((i) => i.message).join()).toMatch(/identity AND specifications/);
  });
  it("refuses 'client-confirmed' without evidence, and facts before confirmation", () => {
    const c = base();
    c.products[0]!.status.identity = "client-confirmed";
    expect(validateConfig(c).config).toBeNull();
    const d = base();
    d.products[0]!.facts = { price: 1000 };
    expect(validateConfig(d).config).toBeNull();
  });
  it("refuses paths, bad IDs, mismatched prefixes and a photo used by two products", () => {
    const c = base();
    c.sourceLabel = "C:\\Users\\someone\\photos";
    expect(validateConfig(c).config).toBeNull();
    const d = base();
    d.products[0]!.id = "GS-NCK-001";
    expect(validateConfig(d).config).toBeNull();
    const e = base();
    e.products.push({ ...e.products[0]!, id: "GS-EAR-002" });
    expect(validateConfig(e).issues.map((i) => i.message).join()).toMatch(/one photo belongs to one product/);
  });
  it("marks manifest text as provisional until specifications are confirmed", async () => {
    const F = await fixture();
    const r = await runClientCatalog({ source: F.src, vault: F.vault, config: F.configFile, mode: "apply" });
    expect(r.ok).toBe(true);
    for (const p of readManifest(F.vault)!.products) {
      expect(p.title.status).toBe("provisional");
      expect(p.status.publication).toBe("not-approved");
      expect(p.missing).toContain("price");
    }
    const map = JSON.parse(readFileSync(path.join(F.vault, "medusa-map.json"), "utf8"));
    expect(map.entries).toEqual({}); // never auto-filled
  }, 180_000);
});
