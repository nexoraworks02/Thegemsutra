/**
 * Client catalog image route (LOCAL DEVELOPMENT AND TESTING ONLY).
 *
 *   GET /client-catalog/img/:photoId/:file      e.g. /client-catalog/img/ph_0123456789abcdef/w1080-a1b2c3d4e5.webp
 *
 * Serves only optimised derivatives listed in the ACTIVE manifest of the private client asset vault,
 * for photos that are in the gallery of a non-retired product. Originals, configs, manifests and any
 * other file are never served. Every other request is a plain 404 with no details.
 *
 * Off unless ALL hold:
 * - CLIENT_CATALOG_DIR is set and NODE_ENV is not "production" (no override: never in hosted builds);
 * - the folder carries the vault marker written by the pipeline;
 * - the TCP peer is a loopback address AND the Host header names a loopback host
 *   (the Host header alone can be forged; the socket address cannot).
 * Paths are never built from request text: the photo id and file name must match fixed patterns and
 * the exact vault-relative path must appear in the manifest. File names are content-hashed, so
 * responses are immutable and cached as such.
 */
import { createHash } from "node:crypto";
import { existsSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { Hono } from "hono";
import { isLoopbackAddress, isLoopbackRequest, socketPeer, type PeerFn } from "../loopback";
import { VAULT_MARKER } from "./pipeline";
import { MANIFEST_SCHEMA, type Manifest } from "./schema";

const PHOTO_RE = /^ph_[0-9a-f]{16}$/;
const FILE_RE = /^w\d{2,4}-[0-9a-f]{10}\.(webp|avif)$/;
const NOINDEX = { "X-Robots-Tag": "noindex, nofollow" };
const TYPES = { webp: "image/webp", avif: "image/avif" } as const;

export { isLoopbackAddress };

export function clientCatalogEnabled(env: NodeJS.ProcessEnv = process.env): string | null {
  const dir = env.CLIENT_CATALOG_DIR?.trim();
  if (!dir || env.NODE_ENV === "production") return null;
  return path.resolve(dir);
}

export function clientCatalogRoutes(dir: string | null, opts: { peerAddress?: PeerFn } = {}): Hono {
  const app = new Hono();
  const notFound = () => new Response("Not found", { status: 404, headers: { ...NOINDEX, "Content-Type": "text/plain" } });
  if (!dir) {
    app.all("*", () => notFound());
    return app;
  }
  const peer = opts.peerAddress ?? socketPeer;

  app.use("*", async (c, next) => {
    if (!isLoopbackRequest(c, peer) || !existsSync(path.join(dir, VAULT_MARKER))) return notFound();
    await next();
  });

  // Active manifest, re-read when current.json or the manifest changes (rollback takes effect at once).
  let memo: { key: string; allowed: Map<string, { sha256: string; format: "webp" | "avif" }> } | null = null;
  const allowedFiles = () => {
    try {
      const curFile = path.join(dir, "current.json");
      const version = (JSON.parse(readFileSync(curFile, "utf8")) as { version?: string }).version ?? "";
      if (!/^v\d{4}$/.test(version)) return null;
      const mFile = path.join(dir, "manifests", `${version}.json`);
      const key = `${version}:${statSync(curFile).mtimeMs}:${statSync(mFile).mtimeMs}`;
      if (memo?.key === key) return memo.allowed;
      const m = JSON.parse(readFileSync(mFile, "utf8")) as Manifest;
      if (m.schema !== MANIFEST_SCHEMA) return null;
      const shown = new Set(m.products.filter((p) => !p.retired).flatMap((p) => p.gallery.map((g) => g.photo)));
      const allowed = new Map<string, { sha256: string; format: "webp" | "avif" }>();
      for (const ph of m.photos) if (shown.has(ph.id)) for (const d of ph.derivatives) allowed.set(d.file, { sha256: d.sha256, format: d.format });
      memo = { key, allowed };
      return allowed;
    } catch {
      return null;
    }
  };

  const cache = new Map<string, Buffer>();
  app.get("/img/:photo/:file", (c) => {
    const photo = c.req.param("photo");
    const file = c.req.param("file");
    if (!PHOTO_RE.test(photo) || !FILE_RE.test(file)) return notFound();
    const rel = `derivatives/${photo}/${file}`;
    const entry = allowedFiles()?.get(rel);
    if (!entry) return notFound();
    const etag = `"${entry.sha256}"`;
    if (c.req.header("if-none-match") === etag) return c.body(null, 304, { ...NOINDEX, ETag: etag });
    let buf = cache.get(rel);
    if (!buf) {
      try {
        buf = readFileSync(path.join(dir, "derivatives", photo, file)); // both parts pattern-checked and manifest-listed
      } catch {
        return notFound();
      }
      if (createHash("sha256").update(buf).digest("hex") !== entry.sha256) return notFound(); // tampered or stale file
      cache.set(rel, buf);
      if (cache.size > 400) cache.delete(cache.keys().next().value!);
    }
    return c.body(new Uint8Array(buf), 200, { ...NOINDEX, "Content-Type": TYPES[entry.format], "Cache-Control": "public, max-age=31536000, immutable", ETag: etag, "X-Content-Type-Options": "nosniff" });
  });

  app.all("*", () => notFound());
  app.onError(() => new Response("Server error", { status: 500, headers: { ...NOINDEX, "Content-Type": "text/plain" } }));
  return app;
}
