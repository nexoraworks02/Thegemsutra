import { readdirSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { CLIENT_HANDLE_RE, clientRouteDecision, clientTestAllowed, clientTestEnabled, isClientTestLine, isLoopbackBackend } from "./client-guard";

describe("clientRouteDecision", () => {
  it("allows the collection and well-formed product handles", () => {
    for (const p of ["/test/client", "/test/client/"]) expect(clientRouteDecision(p).action, p).toBe("allow");
    expect(clientRouteDecision("/test/client/gs-ear-003")).toEqual({ action: "check-handle", handle: "gs-ear-003" });
    expect(clientRouteDecision("/test/client/gs-nck-001").action).toBe("check-handle");
  });
  it("refuses malformed handles, traversal and unknown paths", () => {
    for (const p of ["/test", "/test/client/GS-EAR-003", "/test/client/gs-ear-3", "/test/client/demo-rng-001-x", "/test/client/..%2F..%2Fetc", "/test/client/gs-ear-003/extra", "/test/other", "/test/client/gs-xyz-001"]) {
      expect(clientRouteDecision(p).action, p).toBe("not-found");
    }
    expect(CLIENT_HANDLE_RE.test("gs-ear-003")).toBe(true);
  });
});

describe("clientTestAllowed / clientTestEnabled", () => {
  it("development: allowed", () => {
    expect(clientTestAllowed({ NODE_ENV: "development" }, "example.com")).toBe(true);
    expect(clientTestEnabled({ NODE_ENV: "development" })).toBe(true);
  });
  it("production: never by default, and the flag alone is not enough for a public host", () => {
    expect(clientTestAllowed({ NODE_ENV: "production" }, "localhost")).toBe(false);
    expect(clientTestAllowed({ NODE_ENV: "production", ENABLE_CLIENT_TEST_CATALOG: "true" }, "shop.example.com")).toBe(false);
    expect(clientTestAllowed({ NODE_ENV: "production", ENABLE_CLIENT_TEST_CATALOG: "1" }, "localhost")).toBe(false);
    expect(clientTestEnabled({ NODE_ENV: "production" })).toBe(false);
  });
  it("production: only the explicit local flag on a loopback host", () => {
    for (const h of ["localhost", "127.0.0.1", "[::1]"]) expect(clientTestAllowed({ NODE_ENV: "production", ENABLE_CLIENT_TEST_CATALOG: "true" }, h), h).toBe(true);
  });
});

describe("isLoopbackBackend", () => {
  it("accepts only a backend on this machine", () => {
    expect(isLoopbackBackend("http://127.0.0.1:9001")).toBe(true);
    expect(isLoopbackBackend("http://localhost:9000")).toBe(true);
    for (const u of ["https://api.example.com", "http://192.168.0.10:9001", "file:///etc/passwd", "", undefined, "not a url"]) expect(isLoopbackBackend(u), String(u)).toBe(false);
  });
});

describe("isClientTestLine", () => {
  it("recognises the importer's server-written test SKUs only", () => {
    expect(isClientTestLine({ variant_sku: "GS-EAR-003-T1" })).toBe(true);
    for (const s of ["JS0001", "DEMO-RNG-001-A", "GS-EAR-003", "gs-ear-003-t1", null, undefined]) expect(isClientTestLine({ variant_sku: s }), String(s)).toBe(false);
  });
});

describe("build-time exclusion", () => {
  it("every route file under /test is a `.client.tsx` page (absent from normal production builds)", () => {
    const dir = path.resolve(__dirname, "..", "app", "test");
    const files: string[] = [];
    const walk = (d: string) => readdirSync(d).forEach((f) => (statSync(path.join(d, f)).isDirectory() ? walk(path.join(d, f)) : files.push(f)));
    walk(dir);
    expect(files.length).toBeGreaterThan(0);
    for (const f of files) expect(f, f).toMatch(/\.client\.tsx$/);
  });
});

describe("photo-personalisation test routes", () => {
  it("allows the list and well-formed fixture handles (checked against the backend)", () => {
    expect(clientRouteDecision("/test/personalise").action).toBe("allow");
    expect(clientRouteDecision("/test/personalise/test-photo-name-necklace")).toEqual({ action: "check-photo-handle", handle: "test-photo-name-necklace" });
  });
  it("refuses client products, traversal and malformed handles", () => {
    for (const p of ["/test/personalise/gs-nck-002", "/test/personalise/test-photo-x", "/test/personalise/..%2Fetc", "/test/personalise/test-photo-name-necklace/x", "/test/personalise/TEST-PHOTO-NAME"]) {
      expect(clientRouteDecision(p).action, p).toBe("not-found");
    }
  });
});
