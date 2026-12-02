#!/usr/bin/env node
/**
 * THEGEMSUTRA - isolated M2 commerce TEST environment launcher (local only).
 *
 *   npm run m2test -- init         create apps/backend/.env.m2test + apps/storefront/.env.m2test (new secrets)
 *   npm run m2test -- db           start the separate PostgreSQL instance (port 5433, .pgdata-m2test)
 *   npm run m2test -- mark         one-time: label the fresh test database (sentinel comment)
 *   npm run m2test -- preflight    run every isolation check, change nothing
 *   npm run m2test -- migrate      Medusa migrations on the TEST database only
 *   npm run m2test -- seed         minimal seed (region, delivery, code-catalog designs) on the TEST database only
 *   npm run m2test -- designs      copy the JS0001-JS0003 design definitions (JSON only) from the dev database
 *   npm run m2test -- fixtures     security-test fixtures (standard item, legacy-style variant) - test DB only
 *   npm run m2test -- security     cart security test suite against the test backend (127.0.0.1:9001) only
 *   npm run m2test -- hooks        workflow-level security hooks, called directly (test DB only)
 *   npm run m2test -- standard <plan|apply|cleanup-plan|cleanup> [--reset-stock] [--accept-image-changes]
 *                                  M2.3 standard demo products (5 approved), test DB only
 *   npm run m2test -- standard-test  inventory / cart / image tests for those products
 *   npm run m2test -- client <plan|apply|cleanup-plan|cleanup> [--batch n|all] [--reset-stock] [--accept-image-changes]
 *                                  real client products in batches (test listings), test DB only
 *   npm run m2test -- client-test  gallery / price / stock / cart tests for those products
 *   npm run m2test -- photo-fixtures  synthetic photo-personalised test products (not client products)
 *   npm run m2test -- photo-test   photo-personalisation route / cart / checkout / workshop tests
 *   npm run m2test -- backend      test backend on 127.0.0.1:9001
 *   npm run m2test -- storefront   test storefront on 127.0.0.1:3001
 *   npm run m2test -- verify       read-only comparison of the original and the test database
 *
 * Isolation is FAIL-CLOSED. Before anything touches a database:
 * - the test settings must name 127.0.0.1/localhost, port 5433, database "jemsutra_m2test", and
 *   must define every key of apps/backend/.env (Medusa loads .env and would otherwise fill gaps
 *   from the original environment); secrets must differ from the original ones;
 * - the server itself must report port 5433, database "jemsutra_m2test", data directory
 *   apps/backend/.pgdata-m2test, and carry the sentinel comment set by `mark`;
 * - child processes get a rebuilt environment: every original database / secret / storefront
 *   variable is removed first, then only the test values are set.
 * Any failed check stops the command before it runs.
 */
import { spawn } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { existsSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const BACKEND = path.join(ROOT, "apps", "backend");
const STOREFRONT = path.join(ROOT, "apps", "storefront");
const FILES = {
  backendTest: path.join(BACKEND, ".env.m2test"),
  backendTemplate: path.join(BACKEND, "env.m2test.example"),
  backendMain: path.join(BACKEND, ".env"),
  storefrontTest: path.join(STOREFRONT, ".env.m2test"),
  storefrontTemplate: path.join(STOREFRONT, "env.m2test.example"),
  storefrontMain: path.join(STOREFRONT, ".env.local"),
};
const EXPECT = {
  hosts: new Set(["127.0.0.1", "localhost", "::1", "[::1]"]),
  port: 5433,
  database: "jemsutra_m2test",
  dataDirName: ".pgdata-m2test",
  dataDir: path.join(BACKEND, ".pgdata-m2test"),
  backendPort: 9001,
  storefrontPort: 3001,
  outbox: ".outbox-m2test",
  nextDist: ".next-m2test",
};
const ORIGINAL = { port: 5432, database: "jemsutra" };
const SENTINEL = "thegemsutra:m2-commerce-test:isolated";
/** Secrets that must never be shared between the original and the test environment. */
const SECRET_KEYS = ["JWT_SECRET", "COOKIE_SECRET", "INTERNAL_API_KEY", "REVALIDATE_SECRET", "ADMIN_PASSWORD"];

const require = createRequire(path.join(BACKEND, "package.json"));
const { Client } = require("pg");

// ---------------------------------------------------------------- helpers

function parseEnv(file) {
  if (!existsSync(file)) return null;
  const out = {};
  for (const line of readFileSync(file, "utf8").split(/\r?\n/)) {
    const m = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/.exec(line);
    if (!m || line.trimStart().startsWith("#")) continue;
    out[m[1]] = m[2].replace(/^(['"])(.*)\1$/, "$2");
  }
  return out;
}

class Check {
  constructor(title) {
    this.title = title;
    this.rows = [];
  }
  ok(label, detail = "") {
    this.rows.push({ pass: true, label, detail });
  }
  fail(label, detail = "") {
    this.rows.push({ pass: false, label, detail });
  }
  expect(cond, label, detail = "") {
    (cond ? this.ok : this.fail).call(this, label, detail);
    return cond;
  }
  get passed() {
    return this.rows.every((r) => r.pass);
  }
  print() {
    console.log(`\n${this.title}`);
    for (const r of this.rows) console.log(`  ${r.pass ? "PASS" : "FAIL"}  ${r.label}${r.detail ? ` - ${r.detail}` : ""}`);
  }
  orExit() {
    this.print();
    if (!this.passed) {
      console.error("\nREFUSED: isolation checks failed. Nothing was run.");
      process.exit(1);
    }
  }
}

const samePath = (a, b) => {
  const norm = (p) => {
    let r = p;
    try {
      r = realpathSync(p);
    } catch {
      /* not created yet */
    }
    return path.resolve(r).replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();
  };
  return norm(a) === norm(b);
};

function loadSettings() {
  const test = parseEnv(FILES.backendTest);
  const main = parseEnv(FILES.backendMain) ?? {};
  const sfTest = parseEnv(FILES.storefrontTest);
  const sfMain = parseEnv(FILES.storefrontMain) ?? {};
  if (!test || !sfTest) {
    console.error("Test settings missing. Run: npm run m2test -- init");
    process.exit(1);
  }
  return { test, main, sfTest, sfMain };
}

/** Static checks on the settings files (no connections). */
function configChecks({ test, main }) {
  const c = new Check("Test backend settings (apps/backend/.env.m2test)");
  const missing = Object.keys(main).filter((k) => !(k in test));
  c.expect(missing.length === 0, "defines every key of apps/backend/.env (no inheritance through Medusa's loadEnv)", missing.length ? `missing: ${missing.join(", ")}` : `${Object.keys(main).length} keys`);
  const placeholders = Object.entries(test).filter(([, v]) => /__[A-Z_]+__/.test(v)).map(([k]) => k);
  c.expect(placeholders.length === 0, "no unfilled placeholders", placeholders.join(", "));
  let url = null;
  try {
    url = new URL(test.DATABASE_URL);
  } catch {
    /* reported below */
  }
  c.expect(!!url && /^postgres(ql)?:$/.test(url.protocol), "DATABASE_URL is a PostgreSQL URL");
  if (url) {
    c.expect(EXPECT.hosts.has(url.hostname), "DATABASE_URL host is loopback", url.hostname);
    c.expect(Number(url.port) === EXPECT.port, `DATABASE_URL port is ${EXPECT.port}`, url.port || "(default 5432)");
    c.expect(url.pathname === `/${EXPECT.database}`, `DATABASE_URL database is ${EXPECT.database}`, url.pathname.slice(1));
  }
  c.expect(test.DATABASE_URL !== main.DATABASE_URL, "DATABASE_URL differs from the original");
  c.expect(test.DB_NAME === EXPECT.database, `DB_NAME is ${EXPECT.database}`, test.DB_NAME);
  for (const k of SECRET_KEYS) {
    if (k in test) c.expect(!!test[k] && test[k] !== main[k], `${k} is set and differs from the original`);
  }
  let store = null;
  try {
    store = new URL(test.STORE_URL);
  } catch {
    /* reported below */
  }
  c.expect(!!store && EXPECT.hosts.has(store.hostname) && Number(store.port) === EXPECT.storefrontPort, `STORE_URL is the test storefront (:${EXPECT.storefrontPort})`, test.STORE_URL);
  c.expect(test.OUTBOX_DIR === EXPECT.outbox, `OUTBOX_DIR is ${EXPECT.outbox}`, test.OUTBOX_DIR);
  return c;
}

/** Live checks against the server the URL points to (read-only transaction). */
async function databaseChecks(databaseUrl, { requireSentinel = true } = {}) {
  const c = new Check("Database server identity (read-only)");
  const client = new Client({ connectionString: databaseUrl, connectionTimeoutMillis: 4000 });
  try {
    await client.connect();
  } catch (e) {
    c.fail("connect to the test database", e.message);
    return { check: c, info: null };
  }
  try {
    await client.query("BEGIN TRANSACTION READ ONLY");
    const { rows } = await client.query(`SELECT current_database() AS db, current_setting('port') AS port,
      current_setting('data_directory') AS data_dir, coalesce(host(inet_server_addr()), 'local') AS addr,
      shobj_description((SELECT oid FROM pg_database WHERE datname = current_database()), 'pg_database') AS label,
      (SELECT count(*) FROM information_schema.tables WHERE table_schema = 'public')::int AS tables`);
    await client.query("ROLLBACK");
    const info = rows[0];
    c.expect(info.db === EXPECT.database, `server reports database ${EXPECT.database}`, info.db);
    c.expect(Number(info.port) === EXPECT.port, `server reports port ${EXPECT.port}`, info.port);
    c.expect(Number(info.port) !== ORIGINAL.port && info.db !== ORIGINAL.database, "not the original database (jemsutra on 5432)");
    c.expect(samePath(info.data_dir, EXPECT.dataDir), `server data directory is apps/backend/${EXPECT.dataDirName}`, info.data_dir);
    c.expect(["127.0.0.1", "::1", "local"].includes(info.addr), "connection is to a loopback address", info.addr);
    if (requireSentinel) c.expect(info.label === SENTINEL, "database carries the M2 test sentinel", info.label ?? "(none - run `mark` once)");
    return { check: c, info };
  } finally {
    await client.end().catch(() => {});
  }
}

/** Environment for child processes: original variables removed, test variables set. */
function childEnv(vars, extraStrip = []) {
  const { main, sfMain } = loadSettings();
  const env = { ...process.env };
  const strip = new Set([
    ...Object.keys(main),
    ...Object.keys(sfMain),
    ...extraStrip,
    "DATABASE_URL", "DB_NAME", "PGHOST", "PGPORT", "PGDATABASE", "PGUSER", "PGPASSWORD", "PGDATA", "PG_DATA_DIR",
    "REDIS_URL", "HOST", "PORT", "OUTBOX_DIR", "NEXT_DIST_DIR", "HMR_PORT", "HMR_BIND_HOST", "ENABLE_DEMO_CATALOG", "DEMO_CATALOG_DIR",
  ]);
  for (const k of Object.keys(env)) {
    if (strip.has(k) || k.startsWith("NEXT_PUBLIC_") || k.startsWith("MEDUSA_")) delete env[k];
  }
  return { ...env, ...vars };
}

function run(cmd, args, cwd, env) {
  console.log(`\n> ${cmd} ${args.join(" ")}   (in ${path.relative(ROOT, cwd) || "."})`);
  return new Promise((resolve) => {
    const child = spawn(cmd, args, { cwd, env, stdio: "inherit", shell: process.platform === "win32" });
    const stop = () => child.kill("SIGINT");
    process.on("SIGINT", stop);
    process.on("SIGTERM", stop);
    child.on("exit", (code) => resolve(code ?? 1));
  });
}

async function readOnly(url, sql) {
  const client = new Client({ connectionString: url, connectionTimeoutMillis: 4000 });
  await client.connect();
  try {
    await client.query("BEGIN TRANSACTION READ ONLY");
    const r = await client.query(sql);
    await client.query("ROLLBACK");
    return r.rows;
  } finally {
    await client.end().catch(() => {});
  }
}

async function guardedDatabase(opts) {
  const s = loadSettings();
  configChecks(s).orExit();
  const { check, info } = await databaseChecks(s.test.DATABASE_URL, opts);
  check.orExit();
  return { ...s, info };
}

// ---------------------------------------------------------------- commands

const commands = {
  async init() {
    for (const f of [FILES.backendTest, FILES.storefrontTest]) {
      if (existsSync(f)) {
        console.error(`${path.relative(ROOT, f)} already exists; not overwriting it.`);
        process.exit(1);
      }
    }
    const secret = () => randomBytes(32).toString("hex");
    const revalidate = secret();
    const backend = readFileSync(FILES.backendTemplate, "utf8")
      .replace(/^REVALIDATE_SECRET=__GENERATED__$/m, `REVALIDATE_SECRET=${revalidate}`)
      .replace(/__GENERATED__/g, () => secret());
    const storefront = readFileSync(FILES.storefrontTemplate, "utf8").replace("__SAME_AS_TEST_BACKEND__", revalidate);
    writeFileSync(FILES.backendTest, backend, { flag: "wx" });
    writeFileSync(FILES.storefrontTest, storefront, { flag: "wx" });
    console.log("Created apps/backend/.env.m2test and apps/storefront/.env.m2test with new secrets (git-ignored; values not printed).");
    configChecks(loadSettings()).print();
  },

  async db() {
    const s = loadSettings();
    configChecks(s).orExit();
    const url = new URL(s.test.DATABASE_URL);
    const env = childEnv({ PGPORT: url.port, DB_NAME: EXPECT.database, PG_DATA_DIR: EXPECT.dataDirName });
    process.exit(await run("node", ["scripts/db.mjs"], BACKEND, env));
  },

  async mark() {
    const s = loadSettings();
    configChecks(s).orExit();
    const { check, info } = await databaseChecks(s.test.DATABASE_URL, { requireSentinel: false });
    if (info && info.label !== SENTINEL) check.expect(info.tables === 0, "database is fresh (no tables yet) before it is labelled", `${info.tables} tables`);
    check.orExit();
    if (info.label === SENTINEL) return console.log("\nAlready labelled; nothing to do.");
    const client = new Client({ connectionString: s.test.DATABASE_URL });
    await client.connect();
    await client.query(`COMMENT ON DATABASE ${EXPECT.database} IS '${SENTINEL}'`);
    await client.end();
    console.log(`\nLabelled ${EXPECT.database} on port ${EXPECT.port} with the M2 test sentinel.`);
  },

  async preflight() {
    const s = await guardedDatabase();
    const sf = storefrontChecks(s);
    sf.print();
    console.log(sf.passed ? "\nAll isolation checks passed." : "\nStorefront settings incomplete (run `seed` first).");
  },

  async migrate() {
    const { test } = await guardedDatabase();
    process.exit(await run("npx", ["medusa", "db:migrate"], BACKEND, childEnv(test)));
  },

  async seed() {
    const { test } = await guardedDatabase();
    const [{ regions }] = await readOnly(test.DATABASE_URL, "SELECT count(*)::int AS regions FROM region WHERE deleted_at IS NULL");
    if (regions > 0) {
      console.error("\nREFUSED: the test database is already seeded (a region exists). Seeding twice would duplicate records.");
      process.exit(1);
    }
    const code = await run("npx", ["medusa", "exec", "./src/scripts/seed.ts"], BACKEND, childEnv(test));
    if (code !== 0) process.exit(code);
    const keys = await readOnly(test.DATABASE_URL, "SELECT token FROM api_key WHERE type = 'publishable' AND revoked_at IS NULL ORDER BY created_at LIMIT 1");
    if (!keys[0]) {
      console.error("No publishable key found after seeding.");
      process.exit(1);
    }
    const sf = readFileSync(FILES.storefrontTest, "utf8").replace(/^NEXT_PUBLIC_MEDUSA_PUBLISHABLE_KEY=.*$/m, `NEXT_PUBLIC_MEDUSA_PUBLISHABLE_KEY=${keys[0].token}`);
    writeFileSync(FILES.storefrontTest, sf);
    console.log("\nSeed complete. The test publishable key was written to apps/storefront/.env.m2test (not printed).");
  },

  /** Copy the development database's design definitions (definition JSON only) into the test database. */
  async designs() {
    const { test, main } = await guardedDatabase();
    const rows = await readOnly(main.DATABASE_URL, "SELECT status, definition FROM design WHERE deleted_at IS NULL AND style_code IN ('JS0001','JS0002','JS0003') ORDER BY style_code");
    if (rows.length !== 3) {
      console.error(`Expected JS0001-JS0003 in the development database, found ${rows.length}.`);
      process.exit(1);
    }
    const file = path.join(os.tmpdir(), `m2test-designs-${process.pid}.json`);
    writeFileSync(file, JSON.stringify(rows), { flag: "wx" });
    try {
      const code = await run("npx", ["medusa", "exec", "./src/scripts/m2test-sync-designs.ts"], BACKEND, childEnv({ ...test, M2TEST_DESIGNS_FILE: file }));
      if (code !== 0) process.exit(code);
    } finally {
      rmSync(file, { force: true });
    }
    // Confirm the definitions now match exactly (order-insensitive comparison).
    const canon = (v) => (Array.isArray(v) ? v.map(canon) : v && typeof v === "object" ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, canon(v[k])])) : v);
    const after = await readOnly(test.DATABASE_URL, "SELECT style_code, status, definition FROM design WHERE deleted_at IS NULL ORDER BY style_code");
    const c = new Check("Design definitions: development vs test");
    for (const r of rows) {
      const t = after.find((a) => a.style_code === r.definition.styleCode);
      c.expect(!!t && t.status === r.status && JSON.stringify(canon(t.definition)) === JSON.stringify(canon(r.definition)), `${r.definition.styleCode} identical (${r.status})`);
    }
    c.orExit();
  },

  /** Security-test fixtures (standard item + legacy-style personalised variant), test database only. */
  async fixtures() {
    const { test } = await guardedDatabase();
    process.exit(await run("npx", ["medusa", "exec", "./src/scripts/m2test-fixtures.ts"], BACKEND, childEnv(test)));
  },

  /** Synthetic photo-personalised products (test fixtures, not client products) - test database only. */
  async "photo-fixtures"() {
    const { test } = await guardedDatabase();
    process.exit(await run("npx", ["medusa", "exec", "./src/scripts/m2test-photo-fixtures.ts"], BACKEND, childEnv({ ...test, M2TEST_WRITES: "allowed-by-launcher" })));
  },

  /** Photo-personalisation tests: route, pricing, cart, tampering, checkout integrity, workshop data. */
  async "photo-test"() {
    const s = await guardedDatabase();
    const c = await testBackendChecks(s);
    c.orExit();
    const env = { ...process.env, M2TEST_DATABASE_URL: s.test.DATABASE_URL, M2TEST_PUBLISHABLE_KEY: s.sfTest.NEXT_PUBLIC_MEDUSA_PUBLISHABLE_KEY };
    process.exit(await run("node", ["--test", "--test-concurrency=1", "--test-reporter=spec", path.join(ROOT, "scripts", "m2test-photo-personalisation.test.mjs")], ROOT, env));
  },

  /** Workflow-level hook checks (Medusa workflows called directly, no HTTP), test database only. */
  async hooks() {
    const { test } = await guardedDatabase();
    process.exit(await run("npx", ["medusa", "exec", "./src/scripts/m2test-hook-check.ts"], BACKEND, childEnv(test)));
  },

  /** Cart security test suite against the TEST backend (127.0.0.1:9001) only. */
  async security() {
    const s = await guardedDatabase();
    const c = storefrontChecks(s);
    c.orExit();
    const env = { ...process.env, M2TEST_DATABASE_URL: s.test.DATABASE_URL, M2TEST_PUBLISHABLE_KEY: s.sfTest.NEXT_PUBLIC_MEDUSA_PUBLISHABLE_KEY, M2TEST_ORIGINAL_KEY: s.sfMain.NEXT_PUBLIC_MEDUSA_PUBLISHABLE_KEY ?? "" };
    const args = ["--test", "--test-concurrency=1", "--test-reporter=spec", path.join(ROOT, "scripts", "m2test-cart-security.test.mjs")];
    process.exit(await run("node", args, ROOT, env));
  },

  /**
   * M2.3 standard demo products: `standard plan|apply|cleanup-plan|cleanup [--reset-stock] [--accept-image-changes]`.
   * Validates the reviewed spec against the authoritative Demo Catalog and the image service,
   * checks the test backend, then runs the guarded importer in the TEST database only.
   */
  async standard() {
    const mode = process.argv[3];
    const flags = new Set(process.argv.slice(4));
    if (!["plan", "apply", "cleanup-plan", "cleanup"].includes(mode)) {
      console.error("Usage: npm run m2test -- standard <plan | apply | cleanup-plan | cleanup> [--reset-stock] [--accept-image-changes]");
      process.exit(2);
    }
    const s = await guardedDatabase();
    const c = await testBackendChecks(s);
    const input = await standardInput(s, c, { needImages: mode === "plan" || mode === "apply", acceptImageChanges: flags.has("--accept-image-changes") });
    c.orExit();
    input.resetStock = flags.has("--reset-stock");
    const file = path.join(os.tmpdir(), `m2test-standard-${process.pid}.json`);
    writeFileSync(file, JSON.stringify(input), { flag: "wx" });
    try {
      const env = childEnv({ ...s.test, M2TEST_STANDARD_MODE: mode, M2TEST_STANDARD_INPUT: file, M2TEST_WRITES: "allowed-by-launcher" });
      process.exit(await run("npx", ["medusa", "exec", "./src/scripts/m2test-standard-catalog.ts"], BACKEND, env));
    } finally {
      rmSync(file, { force: true });
    }
  },

  /** M2.3 inventory / cart / image tests for the standard demo products (test backend + test DB only). */
  async "standard-test"() {
    const s = await guardedDatabase();
    const c = await testBackendChecks(s);
    const input = await standardInput(s, c, { needImages: true, acceptImageChanges: false });
    c.orExit();
    const specFile = path.join(os.tmpdir(), `m2test-standard-expect-${process.pid}.json`);
    writeFileSync(specFile, JSON.stringify(input), { flag: "wx" });
    try {
      const env = { ...process.env, M2TEST_DATABASE_URL: s.test.DATABASE_URL, M2TEST_PUBLISHABLE_KEY: s.sfTest.NEXT_PUBLIC_MEDUSA_PUBLISHABLE_KEY, M2TEST_STANDARD_EXPECT: specFile };
      process.exit(await run("node", ["--test", "--test-concurrency=1", "--test-reporter=spec", path.join(ROOT, "scripts", "m2test-standard-products.test.mjs")], ROOT, env));
    } finally {
      rmSync(specFile, { force: true });
    }
  },

  /**
   * First 8 real client products: `client plan|apply|cleanup-plan|cleanup [--reset-stock] [--accept-image-changes]`.
   * Verifies the spec against the ACTIVE client catalog manifest (private vault) and the local image
   * route, checks the test backend, then runs the guarded importer in the TEST database only.
   */
  async client() {
    const mode = process.argv[3];
    const flags = new Set(process.argv.slice(4));
    if (!["plan", "apply", "cleanup-plan", "cleanup"].includes(mode)) {
      console.error("Usage: npm run m2test -- client <plan | apply | cleanup-plan | cleanup> [--batch <n[,n...]|all>] [--reset-stock] [--accept-image-changes]");
      process.exit(2);
    }
    const s = await guardedDatabase();
    const c = await testBackendChecks(s);
    const input = await clientInput(s, c, { needImages: mode === "plan" || mode === "apply", acceptImageChanges: flags.has("--accept-image-changes"), batches: batchArg() });
    c.orExit();
    input.resetStock = flags.has("--reset-stock");
    const file = path.join(os.tmpdir(), `m2test-client-${process.pid}.json`);
    writeFileSync(file, JSON.stringify(input), { flag: "wx" });
    try {
      const env = childEnv({ ...s.test, M2TEST_CLIENT_MODE: mode, M2TEST_CLIENT_INPUT: file, M2TEST_WRITES: "allowed-by-launcher" });
      process.exit(await run("npx", ["medusa", "exec", "./src/scripts/m2test-client-catalog.ts"], BACKEND, env));
    } finally {
      rmSync(file, { force: true });
    }
  },

  /** Gallery / price / stock / cart tests for the imported client products (test backend + test DB only). */
  async "client-test"() {
    const s = await guardedDatabase();
    const c = await testBackendChecks(s);
    const input = await clientInput(s, c, { needImages: true, acceptImageChanges: false, batches: batchArg() });
    c.orExit();
    const specFile = path.join(os.tmpdir(), `m2test-client-expect-${process.pid}.json`);
    writeFileSync(specFile, JSON.stringify(input), { flag: "wx" });
    try {
      const env = { ...process.env, M2TEST_DATABASE_URL: s.test.DATABASE_URL, M2TEST_PUBLISHABLE_KEY: s.sfTest.NEXT_PUBLIC_MEDUSA_PUBLISHABLE_KEY, M2TEST_CLIENT_EXPECT: specFile };
      process.exit(await run("node", ["--test", "--test-concurrency=1", "--test-reporter=spec", path.join(ROOT, "scripts", "m2test-client-products.test.mjs")], ROOT, env));
    } finally {
      rmSync(specFile, { force: true });
    }
  },

  async backend() {
    const { test } = await guardedDatabase();
    const env = childEnv(test);
    process.exit(await run("npx", ["medusa", "develop", "--host", "127.0.0.1", "--port", String(EXPECT.backendPort)], BACKEND, env));
  },

  async storefront() {
    const s = await guardedDatabase();
    const c = storefrontChecks(s);
    const rows = await readOnly(s.test.DATABASE_URL, "SELECT token FROM api_key WHERE type = 'publishable' AND revoked_at IS NULL");
    c.expect(rows.some((r) => r.token === s.sfTest.NEXT_PUBLIC_MEDUSA_PUBLISHABLE_KEY), "publishable key belongs to the TEST database");
    c.orExit();
    const env = childEnv({ ...s.sfTest });
    process.exit(await run("npx", ["next", "dev", "-H", "127.0.0.1", "-p", String(EXPECT.storefrontPort)], STOREFRONT, env));
  },

  async verify() {
    const s = loadSettings();
    const cfg = configChecks(s);
    const { check, info } = await databaseChecks(s.test.DATABASE_URL);
    cfg.print();
    check.print();
    const sql = `SELECT
      current_database() AS database, current_setting('port') AS port, current_setting('data_directory') AS data_directory,
      shobj_description((SELECT oid FROM pg_database WHERE datname = current_database()), 'pg_database') AS label,
      (SELECT count(*) FROM product WHERE deleted_at IS NULL)::int AS products,
      (SELECT string_agg(handle, ', ' ORDER BY handle) FROM product WHERE deleted_at IS NULL) AS handles,
      (SELECT count(*) FROM product_variant WHERE deleted_at IS NULL)::int AS variants,
      (SELECT string_agg(sku, ', ' ORDER BY sku) FROM product_variant WHERE deleted_at IS NULL) AS skus,
      (SELECT count(*) FROM design WHERE deleted_at IS NULL)::int AS designs,
      (SELECT count(*) FROM product WHERE deleted_at IS NULL AND (metadata->>'demo' = 'true' OR handle LIKE 'demo-%'))::int AS demo_products,
      (SELECT count(*) FROM customer WHERE deleted_at IS NULL)::int AS customers,
      (SELECT count(*) FROM "order" WHERE deleted_at IS NULL)::int AS orders,
      (SELECT count(*) FROM cart WHERE deleted_at IS NULL)::int AS carts,
      (SELECT count(*) FROM "user" WHERE deleted_at IS NULL)::int AS admin_users,
      (SELECT count(*) FROM api_key WHERE type = 'publishable' AND revoked_at IS NULL)::int AS publishable_keys,
      (SELECT string_agg(name || ' ' || currency_code, ', ') FROM region WHERE deleted_at IS NULL) AS regions,
      (SELECT string_agg(name, ', ') FROM shipping_option WHERE deleted_at IS NULL) AS shipping_options,
      (SELECT string_agg(id, ', ') FROM payment_provider) AS payment_providers`;
    const mainUrl = s.main.DATABASE_URL;
    const [orig] = await readOnly(mainUrl, sql);
    const [test] = info ? await readOnly(s.test.DATABASE_URL, sql) : [{}];
    console.log("\nRead-only comparison                ORIGINAL (5432)                       TEST (5433)");
    for (const k of Object.keys(orig)) console.log(`  ${k.padEnd(20)} ${String(orig[k] ?? "").padEnd(38).slice(0, 38)} ${String(test[k] ?? "")}`);
    const iso = new Check("Isolation results");
    iso.expect(orig.database === ORIGINAL.database && Number(orig.port) === ORIGINAL.port, "original database still answers as jemsutra on 5432");
    iso.expect(!samePath(orig.data_directory, test.data_directory ?? ""), "the two servers use different data directories");
    iso.expect(orig.label !== SENTINEL, "the original database does NOT carry the test sentinel");
    iso.expect(test.customers === 0 && test.orders === 0 && test.carts === 0, "test database has no customers, orders or carts", `${test.customers}/${test.orders}/${test.carts}`);
    iso.expect(test.demo_products === 0, "no demo catalog products imported", String(test.demo_products));
    iso.expect(test.admin_users === 0, "no admin users in the test database", String(test.admin_users));
    const sfMainKey = s.sfMain.NEXT_PUBLIC_MEDUSA_PUBLISHABLE_KEY;
    const testKeys = await readOnly(s.test.DATABASE_URL, "SELECT token FROM api_key WHERE type = 'publishable'");
    const origKeys = await readOnly(mainUrl, "SELECT token FROM api_key WHERE type = 'publishable'");
    iso.expect(!testKeys.some((k) => origKeys.some((o) => o.token === k.token)), "publishable keys are different in the two databases");
    iso.expect(!testKeys.some((k) => k.token === sfMainKey), "the normal storefront's key is not a test key");
    iso.print();
    process.exit(cfg.passed && check.passed && iso.passed ? 0 : 1);
  },
};

/** The test backend must answer on 127.0.0.1:9001 with the TEST key, and the original backend must refuse that key. */
async function testBackendChecks(s) {
  const c = storefrontChecks(s);
  const key = s.sfTest.NEXT_PUBLIC_MEDUSA_PUBLISHABLE_KEY;
  const status = async (url, k) => {
    try {
      return (await fetch(url, { headers: { "x-publishable-api-key": k }, signal: AbortSignal.timeout(5000) })).status;
    } catch {
      return 0;
    }
  };
  c.expect((await status(`http://127.0.0.1:${EXPECT.backendPort}/health`, key)) === 200, `test backend answers on 127.0.0.1:${EXPECT.backendPort}`);
  c.expect((await status(`http://127.0.0.1:${EXPECT.backendPort}/store/regions`, key)) === 200, "test key is accepted by the test backend");
  const orig = await status("http://localhost:9000/store/regions", key);
  c.expect(orig === 401 || orig === 400 || orig === 0, "test key is refused by the original backend (:9000)", String(orig));
  return c;
}

/** Merge the reviewed spec with the authoritative Demo Catalog; record every problem in `c`. */
async function standardInput(s, c, { needImages, acceptImageChanges }) {
  const spec = JSON.parse(readFileSync(path.join(ROOT, "scripts", "m2test-standard-products.json"), "utf8"));
  c.expect(spec.schema === "thegemsutra.m2test-standard-products" && spec.schemaVersion === 1, "standard product spec schema v1");
  const catDir = path.join(ROOT, "services", "image", ".demo-catalog");
  let catalog = null;
  try {
    const { version } = JSON.parse(readFileSync(path.join(catDir, "current.json"), "utf8"));
    catalog = JSON.parse(readFileSync(path.join(catDir, "versions", `${version}.json`), "utf8"));
  } catch {
    /* reported below */
  }
  c.expect(!!catalog && catalog.environment === "demo", "Demo Catalog (services/image/.demo-catalog) is available", catalog?.version ?? "missing - run catalog:import");
  const imageBase = (s.test.IMAGE_SERVICE_URL ?? "").replace(/\/$/, "");
  const products = [];
  for (const p of spec.products ?? []) {
    const entry = catalog?.products.find((x) => x.id === p.catalog_id);
    if (!c.expect(!!entry, `${p.catalog_id} exists in the Demo Catalog`)) continue;
    c.expect(entry.category === p.category, `${p.catalog_id} category matches the catalog (${entry.category})`, p.category);
    const assetId = entry.images.find((i) => i.role === "primary")?.asset ?? entry.images[0]?.asset;
    const asset = catalog.assets.find((a) => a.id === assetId);
    const sameImage = assetId === p.pinned_asset;
    if (!sameImage && acceptImageChanges) c.ok(`${p.catalog_id} image mapping changed and was accepted`, `${p.pinned_asset} -> ${assetId}`);
    else c.expect(sameImage, `${p.catalog_id} image mapping unchanged (pinned ${p.pinned_asset})`, sameImage ? asset?.source : `catalog now maps ${assetId}; review, update the spec or pass --accept-image-changes`);
    const files = ["card", "full"].every((v) => asset && existsSync(path.join(catDir, asset.variants[v])));
    c.expect(files, `${p.catalog_id} image files exist`);
    const full = `${imageBase}/catalog/img/${assetId}/full.webp?w=1200`;
    const card = `${imageBase}/catalog/img/${assetId}/card.webp?w=600`;
    if (needImages) {
      for (const [label, url] of [["full", full], ["thumbnail", card]]) {
        let st = 0;
        let type = "";
        try {
          const r = await fetch(url, { signal: AbortSignal.timeout(8000) });
          st = r.status;
          type = r.headers.get("content-type") ?? "";
          await r.arrayBuffer();
        } catch {
          /* status 0 */
        }
        c.expect(st === 200 && type === "image/webp", `${p.catalog_id} ${label} image served by the image service`, st === 200 ? type : `HTTP ${st} - is the image service running with DEMO_CATALOG_DIR?`);
      }
    }
    products.push({
      catalog_id: p.catalog_id,
      title: entry.title,
      handle: entry.slug,
      category: spec.categories[p.category],
      option: p.option,
      scenario: p.scenario,
      images: { full, card, asset: assetId, width: asset?.width ?? 0, height: asset?.height ?? 0 },
      variants: p.variants,
    });
  }
  c.expect(products.length === 5, "exactly the 5 approved products", String(products.length));
  return { productType: spec.productType, resetStock: false, products };
}

/**
 * Merge the reviewed client spec with the ACTIVE client catalog manifest; record every problem in `c`.
 * The vault path comes from CLIENT_CATALOG_DIR (environment or services/image/.env); it must carry the
 * vault marker and lie outside this repository. Titles and galleries come from the manifest only.
 */
/** `--batch 2` / `--batch 1,2` / `--batch all` (default all) -> list of batch numbers or null (= all). */
function batchArg() {
  const i = process.argv.indexOf("--batch");
  const v = i > 0 ? process.argv[i + 1] : "all";
  if (!v || v === "all") return null;
  const list = v.split(",").map((x) => Number(x.trim()));
  if (!list.length || list.some((n) => !Number.isInteger(n) || n < 1)) {
    console.error(`Invalid --batch "${v}" (use e.g. 2, 1,2 or all)`);
    process.exit(2);
  }
  return list;
}

/** Only these manifest products may become standard test listings (personalised / uncertain / unreviewed are refused). */
const CLIENT_ELIGIBLE = { classification: "standard", grouping: "visually-reviewed", confidence: ["high", "single"] };
const CLIENT_ROLES = new Set(["product-shot", "model-shot", "studio-render"]);

async function clientInput(s, c, { needImages, acceptImageChanges, batches = null }) {
  const spec = JSON.parse(readFileSync(path.join(ROOT, "scripts", "m2test-client-products.json"), "utf8"));
  c.expect(spec.schema === "thegemsutra.m2test-client-products" && spec.schemaVersion === 1, "client product spec schema v1");
  const ids = (spec.products ?? []).map((p) => p.gs_id);
  c.expect(new Set(ids).size === ids.length, "spec lists every GS id once");
  const selected = (spec.products ?? []).filter((p) => !batches || batches.includes(p.batch ?? 1));
  c.expect(selected.length > 0, `batch selection ${batches ? batches.join(",") : "all"} has products`, String(selected.length));
  const imageEnv = path.join(ROOT, "services", "image", ".env");
  const vault = (process.env.CLIENT_CATALOG_DIR || (existsSync(imageEnv) ? parseEnv(imageEnv).CLIENT_CATALOG_DIR : "") || "").trim();
  const vaultOk = !!vault && existsSync(path.join(vault, ".thegemsutra-client-vault"));
  c.expect(vaultOk, "client asset vault found (CLIENT_CATALOG_DIR, marker present)", vaultOk ? "" : "set CLIENT_CATALOG_DIR");
  const rel = vaultOk ? path.relative(ROOT, path.resolve(vault)) : "";
  c.expect(vaultOk && (rel.startsWith("..") || path.isAbsolute(rel)), "vault is outside the repository");
  let manifest = null;
  try {
    const { version } = JSON.parse(readFileSync(path.join(vault, "current.json"), "utf8"));
    manifest = JSON.parse(readFileSync(path.join(vault, "manifests", `${version}.json`), "utf8"));
  } catch {
    /* reported below */
  }
  c.expect(manifest?.schema === "thegemsutra.client-catalog-manifest", "active client catalog manifest readable", manifest?.version ?? "missing");
  const imageBase = (s.test.IMAGE_SERVICE_URL ?? "").replace(/\/$/, "");
  const products = [];
  for (const p of selected) {
    const m = manifest?.products.find((x) => x.id === p.gs_id);
    if (!c.expect(!!m, `${p.gs_id} exists in the manifest`)) continue;
    c.expect(!m.retired, `${p.gs_id} is not retired`);
    c.expect(
      m.classification === CLIENT_ELIGIBLE.classification && m.status?.grouping === CLIENT_ELIGIBLE.grouping && CLIENT_ELIGIBLE.confidence.includes(m.confidence),
      `${p.gs_id} is an eligible standard product (standard, visually reviewed, high/single confidence)`,
      `${m.classification} / ${m.status?.grouping} / ${m.confidence}`,
    );
    c.expect(m.status?.publication !== "approved" || m.status?.specifications === "client-confirmed", `${p.gs_id} status consistent`);
    const category = spec.categories[m.category];
    c.expect(!!category, `${p.gs_id} category ${m.category} is mapped`);
    const photos = m.gallery.map((g) => g.photo);
    const same = JSON.stringify(photos) === JSON.stringify(p.pinned_gallery);
    if (!same && acceptImageChanges) c.ok(`${p.gs_id} gallery changed and was accepted`, `${p.pinned_gallery} -> ${photos}`);
    else c.expect(same, `${p.gs_id} gallery = pinned photos, in order`, same ? photos.join(", ") : `manifest now has ${photos}; review, update the spec or pass --accept-image-changes`);
    c.expect(m.gallery.length >= 1 && m.gallery.every((g) => CLIENT_ROLES.has(g.role)), `${p.gs_id} gallery has ${m.gallery.length} photo(s) in manifest order`, m.gallery.map((g) => g.role).join(", "));
    const gallery = [];
    let thumbnail = "";
    for (const [i, g] of m.gallery.entries()) {
      const ph = manifest.photos.find((x) => x.id === g.photo);
      const webp = (ph?.derivatives ?? []).filter((d) => d.format === "webp").sort((a, b) => a.width - b.width);
      const full = [...webp].reverse().find((d) => d.width <= 1200) ?? webp[0];
      const thumb = [...webp].reverse().find((d) => d.width <= 800) ?? webp[0];
      if (!c.expect(!!full && !!thumb, `${p.gs_id} photo ${g.photo} has WebP derivatives`)) continue;
      const url = (d) => `${imageBase}/client-catalog/img/${g.photo}/${path.basename(d.file)}`;
      gallery.push({ photo: g.photo, role: g.role, url: url(full), width: full.width, height: full.height, sha256: full.sha256, source_width: ph.width, source_height: ph.height });
      if (i === 0) thumbnail = url(thumb);
      if (needImages) {
        for (const [label, d] of [["gallery", full], ...(i === 0 ? [["thumbnail", thumb]] : [])]) {
          let st = 0;
          let type = "";
          let hash = "";
          try {
            const r = await fetch(url(d), { signal: AbortSignal.timeout(8000) });
            st = r.status;
            type = r.headers.get("content-type") ?? "";
            hash = createHash("sha256").update(Buffer.from(await r.arrayBuffer())).digest("hex");
          } catch {
            /* status 0 */
          }
          c.expect(st === 200 && type === "image/webp" && hash === d.sha256, `${p.gs_id} ${label} image ${i + 1} served with the manifest checksum`, st === 200 ? type : `HTTP ${st} - is the image service running with CLIENT_CATALOG_DIR?`);
        }
      }
    }
    products.push({
      gs_id: p.gs_id,
      batch: p.batch ?? 1,
      title: m.title.value,
      title_status: m.title.status,
      handle: p.gs_id.toLowerCase(),
      category,
      sku: `${p.gs_id}-T1`,
      price: p.price,
      stock: p.stock,
      scenario: p.scenario,
      manifest_version: manifest.version,
      gallery,
      thumbnail,
    });
  }
  c.expect(products.length === selected.length, `all ${selected.length} selected client products resolved`, String(products.length));
  return { productType: spec.productType, option: spec.option, resetStock: false, expectedCount: selected.length, batches: batches ?? "all", products };
}

function storefrontChecks({ sfTest, sfMain, test }) {
  const c = new Check("Test storefront settings (apps/storefront/.env.m2test)");
  let u = null;
  try {
    u = new URL(sfTest.NEXT_PUBLIC_MEDUSA_URL);
  } catch {
    /* reported below */
  }
  c.expect(!!u && EXPECT.hosts.has(u.hostname) && Number(u.port) === EXPECT.backendPort, `NEXT_PUBLIC_MEDUSA_URL is the test backend (:${EXPECT.backendPort})`, sfTest.NEXT_PUBLIC_MEDUSA_URL);
  const key = sfTest.NEXT_PUBLIC_MEDUSA_PUBLISHABLE_KEY ?? "";
  c.expect(!!key && !/__[A-Z_]+__/.test(key), "publishable key filled in by the test seed");
  c.expect(key !== sfMain.NEXT_PUBLIC_MEDUSA_PUBLISHABLE_KEY, "publishable key differs from the normal storefront's");
  c.expect(sfTest.REVALIDATE_SECRET === test.REVALIDATE_SECRET && sfTest.REVALIDATE_SECRET !== sfMain.REVALIDATE_SECRET, "revalidate secret pairs only with the test backend");
  c.expect(sfTest.NEXT_DIST_DIR === EXPECT.nextDist, `NEXT_DIST_DIR is ${EXPECT.nextDist}`, sfTest.NEXT_DIST_DIR);
  c.expect(sfTest.NEXT_PUBLIC_TEST_STOREFRONT === "true", "NEXT_PUBLIC_TEST_STOREFRONT=true (synthetic-details-only checkout)", sfTest.NEXT_PUBLIC_TEST_STOREFRONT ?? "missing");
  c.expect(sfMain.NEXT_PUBLIC_TEST_STOREFRONT !== "true", "the normal storefront is not in test-checkout mode");
  return c;
}

const cmd = process.argv[2];
if (!cmd || !commands[cmd]) {
  console.error(`Usage: npm run m2test -- <${Object.keys(commands).join(" | ")}>`);
  process.exit(2);
}
await commands[cmd]();
