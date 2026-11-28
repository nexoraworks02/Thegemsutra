import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import sharp from "sharp";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { readManifest, runClientCatalog } from "./pipeline";
import { clientCatalogEnabled, clientCatalogRoutes, isLoopbackAddress } from "./routes";
import type { Config } from "./schema";

/* SYNTHETIC FIXTURES ONLY - generated shapes, no client photographs. */
let root = "";
let vault = "";
let configFile = "";
let config: Config;
afterAll(() => rmSync(root, { recursive: true, force: true }));

const shape = (file: string, colour: string, w: number, h: number) =>
  sharp(Buffer.from(`<svg width="${w}" height="${h}" xmlns="http://www.w3.org/2000/svg"><rect width="100%" height="100%" fill="#f7f4ef"/><circle cx="${w / 2}" cy="${h / 2}" r="${w / 4}" fill="${colour}"/></svg>`)).jpeg().toFile(file);
const status = { grouping: "visually-reviewed", identity: "unconfirmed", specifications: "unconfirmed", publication: "not-approved" } as const;

beforeAll(async () => {
  root = mkdtempSync(path.join(tmpdir(), "gs-client-routes-"));
  const src = path.join(root, "source");
  mkdirSync(src);
  await shape(path.join(src, "a.jpg"), "#c9a227", 500, 600);
  await shape(path.join(src, "b.jpg"), "#3355aa", 450, 450);
  await shape(path.join(src, "c.jpg"), "#aa3355", 420, 420);
  copyFileSync(path.join(src, "a.jpg"), path.join(src, "a-copy.jpg"));
  await sharp(readFileSync(path.join(src, "b.jpg"))).jpeg({ quality: 98 }).toFile(path.join(src, "b-resaved.jpg"));
  config = {
    schema: "thegemsutra.client-catalog-config",
    schemaVersion: 1,
    sourceLabel: "synthetic",
    duplicates: { byteIdentical: [["a.jpg", "a-copy.jpg"]], samePhoto: [["b.jpg", "b-resaved.jpg"]], editedCopies: [] },
    products: [
      { id: "GS-EAR-001", category: "earrings", title: "Test earrings", classification: "standard", confidence: "high", gallery: [{ file: "a.jpg", role: "product-shot" }, { file: "b.jpg", role: "model-shot" }], excluded: [{ file: "a-copy.jpg", reason: "copy" }, { file: "b-resaved.jpg", reason: "re-saved" }], status: { ...status } },
      { id: "GS-NCK-001", category: "necklaces", title: "Test necklace", classification: "standard", confidence: "single", gallery: [{ file: "c.jpg", role: "product-shot" }], status: { ...status } },
    ],
  };
  vault = path.join(root, "vault");
  configFile = path.join(root, "grouping.json");
  writeFileSync(configFile, JSON.stringify(config));
  const r = await runClientCatalog({ source: src, vault, config: configFile, mode: "apply" });
  expect(r.ok).toBe(true);
}, 120_000);

const loopbackApp = () => clientCatalogRoutes(vault, { peerAddress: () => "127.0.0.1" });
const fileOf = (name: string, fmt: "webp" | "avif") => {
  const m = readManifest(vault)!;
  const ph = m.photos.find((p) => p.sourceFiles.includes(name))!;
  return { ph, d: ph.derivatives.find((d) => d.format === fmt) };
};
const url = (rel: string) => `http://127.0.0.1/${rel.replace(/^derivatives\//, "img/")}`;

describe("client catalog image route", () => {
  it("serves manifest-listed WebP and AVIF derivatives with immutable caching", async () => {
    const app = loopbackApp();
    for (const fmt of ["webp", "avif"] as const) {
      const { d } = fileOf("a.jpg", fmt);
      const res = await app.request(url(d!.file));
      expect(res.status).toBe(200);
      expect(res.headers.get("content-type")).toBe(fmt === "webp" ? "image/webp" : "image/avif");
      expect(res.headers.get("cache-control")).toContain("immutable");
      expect(res.headers.get("etag")).toBe(`"${d!.sha256}"`);
      expect(res.headers.get("x-robots-tag")).toContain("noindex");
      expect(Buffer.from(await res.arrayBuffer()).equals(readFileSync(path.join(vault, d!.file)))).toBe(true);
      const again = await app.request(url(d!.file), { headers: { "If-None-Match": `"${d!.sha256}"` } });
      expect(again.status).toBe(304);
    }
  });

  it("is restricted to loopback peers and loopback Host names", async () => {
    const { d } = fileOf("a.jpg", "webp");
    const rel = d!.file.replace(/^derivatives\//, "img/");
    expect((await clientCatalogRoutes(vault, { peerAddress: () => "192.168.1.20" }).request(`http://127.0.0.1/${rel}`)).status).toBe(404);
    expect((await clientCatalogRoutes(vault, { peerAddress: () => undefined }).request(`http://127.0.0.1/${rel}`)).status).toBe(404);
    expect((await loopbackApp().request(`http://example.com/${rel}`)).status).toBe(404);
    expect((await clientCatalogRoutes(vault, { peerAddress: () => "::ffff:127.0.0.1" }).request(`http://localhost/${rel}`)).status).toBe(200);
    expect(isLoopbackAddress("10.0.0.1")).toBe(false);
    expect(isLoopbackAddress("::1")).toBe(true);
  });

  it("never serves originals, configs, manifests, traversal paths or unlisted files", async () => {
    const app = loopbackApp();
    const { ph, d } = fileOf("a.jpg", "webp");
    const bad = [
      `http://127.0.0.1/img/${ph.id}/../../${ph.original}`,
      `http://127.0.0.1/img/${ph.id}/..%2F..%2Fprovenance.json`,
      `http://127.0.0.1/img/..%2F..%2Fconfig/grouping.json`,
      `http://127.0.0.1/img/${ph.id}/${path.basename(ph.original)}`,
      `http://127.0.0.1/originals/${ph.sha256.slice(0, 2)}/${path.basename(ph.original)}`,
      `http://127.0.0.1/manifests/v0001.json`,
      `http://127.0.0.1/current.json`,
      `http://127.0.0.1/img/${ph.id}/w400-0000000000.webp`, // pattern-valid, not in manifest
      `http://127.0.0.1/img/ph_0000000000000000/${path.basename(d!.file)}`, // file of another photo id
      `http://127.0.0.1/img/${ph.id}/${path.basename(d!.file)}.png`,
    ];
    for (const u of bad) {
      const res = await app.request(u);
      expect(res.status, u).toBe(404);
      expect(await res.text()).toBe("Not found");
    }
  });

  it("does not serve duplicates or photos of retired products, and follows rollback", async () => {
    const app = loopbackApp();
    const m = readManifest(vault)!;
    expect(m.photos.find((p) => p.sourceFiles.includes("b-resaved.jpg"))!.derivatives).toHaveLength(0);
    const { d } = fileOf("c.jpg", "webp");
    expect((await app.request(url(d!.file))).status).toBe(200);
    const retired = structuredClone(config);
    retired.products[1]!.retired = true;
    writeFileSync(configFile, JSON.stringify(retired));
    const r = await runClientCatalog({ source: path.join(root, "source"), vault, config: configFile, mode: "apply" });
    expect(r.version).toBe("v0002");
    expect((await app.request(url(d!.file))).status).toBe(404);
    writeFileSync(path.join(vault, "current.json"), JSON.stringify({ version: "v0001" })); // rollback pointer
    expect((await app.request(url(d!.file))).status).toBe(200);
  }, 60_000);

  it("refuses a tampered derivative file", async () => {
    const app = clientCatalogRoutes(vault, { peerAddress: () => "127.0.0.1" });
    const { d } = fileOf("b.jpg", "avif");
    writeFileSync(path.join(vault, d!.file), Buffer.from("tampered"));
    expect((await app.request(url(d!.file))).status).toBe(404);
  });

  it("is disabled without CLIENT_CATALOG_DIR, in production, and without the vault marker", async () => {
    expect(clientCatalogEnabled({})).toBeNull();
    expect(clientCatalogEnabled({ CLIENT_CATALOG_DIR: vault, NODE_ENV: "production" })).toBeNull();
    expect(clientCatalogEnabled({ CLIENT_CATALOG_DIR: vault, NODE_ENV: "development" })).toBe(path.resolve(vault));
    expect((await clientCatalogRoutes(null).request("http://127.0.0.1/img/x/y")).status).toBe(404);
    const empty = path.join(root, "no-marker");
    mkdirSync(empty);
    const { d } = fileOf("a.jpg", "webp");
    expect((await clientCatalogRoutes(empty, { peerAddress: () => "127.0.0.1" }).request(url(d!.file))).status).toBe(404);
  });
});
