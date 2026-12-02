import { describe, expect, it } from "vitest";
import {
  buildTrustedPersonalisation,
  isSellable,
  normalisePersonalisation,
  pricePersonalisation,
  summarisePersonalisation,
  validatePersonalisationDef,
  verifyTrustedPersonalisation,
  workshopSpelling,
  type PhotoPersonalisationDef,
} from "./photo-personalisation";

/*
 * SYNTHETIC TEST FIXTURES ONLY. These are not client products and do not describe any real
 * product's supported options (none are confirmed yet). Evidence values are test placeholders.
 */
const evidence = { by: "Test reviewer", date: "2026-12-01", reference: "synthetic fixture" };
const nameNecklace: PhotoPersonalisationDef = {
  productId: "TEST-NAME-001",
  version: 1,
  status: "confirmed",
  evidence,
  basePrice: 5000,
  fields: [
    { kind: "text", key: "name", label: "Name", script: "latin-or-arabic", minLength: 2, maxLength: 10, required: true },
    { kind: "choice", key: "chain", label: "Chain", options: [{ code: "C40", name: "40 cm" }, { code: "C45", name: "45 cm", price: 300 }], required: true },
  ],
};
const letterDisc: PhotoPersonalisationDef = {
  productId: "TEST-LETTER-001",
  version: 3,
  status: "confirmed",
  evidence,
  basePrice: 4000,
  fields: [{ kind: "letter", key: "letter", label: "Letter", letters: ["م", "ن", "س"], required: true }],
};
const initialsBand: PhotoPersonalisationDef = {
  productId: "TEST-INIT-001",
  version: 1,
  status: "confirmed",
  evidence,
  basePrice: 6000,
  fields: [
    { kind: "initials", key: "initials", label: "Initials", letters: ["A", "B", "S", "Z"], count: 2, separator: " & ", required: true },
    { kind: "engraving", key: "inside", label: "Inside engraving", script: "latin", maxLength: 12, allowDigits: true, price: 500 },
  ],
};
const draft: PhotoPersonalisationDef = { ...nameNecklace, productId: "TEST-DRAFT-001", status: "draft", evidence: undefined };

describe("definitions", () => {
  it("valid fixtures have no issues; confirmed ones are sellable", () => {
    for (const d of [nameNecklace, letterDisc, initialsBand]) {
      expect(validatePersonalisationDef(d), d.productId).toEqual([]);
      expect(isSellable(d)).toBe(true);
    }
  });
  it("a draft is never sellable, and confirmed without evidence is invalid", () => {
    expect(isSellable(draft)).toBe(false);
    expect(validatePersonalisationDef(draft)).toEqual([]);
    const noEvidence = { ...nameNecklace, evidence: undefined };
    expect(validatePersonalisationDef(noEvidence).map((i) => i.field)).toContain("evidence");
    expect(isSellable(noEvidence)).toBe(false);
  });
  it("rejects bad structure: duplicate keys/letters, lengths, prices, kinds", () => {
    const bad = {
      ...nameNecklace,
      basePrice: -1,
      fields: [
        { kind: "text", key: "name", label: "Name", script: "latin", maxLength: 500 },
        { kind: "text", key: "name", label: "Again", script: "latin", maxLength: 5, minLength: 9 },
        { kind: "letter", key: "l", label: "L", letters: ["A", "A", "AB"] },
        { kind: "choice", key: "c", label: "C", options: [{ code: "x y", name: "?" }] },
        { kind: "hologram", key: "h", label: "H" },
      ],
    } as unknown as PhotoPersonalisationDef;
    const fields = validatePersonalisationDef(bad).map((i) => i.field);
    for (const f of ["basePrice", "fields[0].maxLength", "fields[1].key", "fields[1].minLength", "fields[2].letters", "fields[3].options", "fields[4].kind"]) expect(fields, f).toContain(f);
  });
});

describe("trusted server-side validation", () => {
  it("normalises names (NFC, trim, single spaces) in Latin or Arabic", () => {
    expect(normalisePersonalisation(nameNecklace, { name: "  Ali   Raza ", chain: "C40" })).toMatchObject({ ok: true, values: { name: "Ali Raza", chain: "C40" } });
    expect(normalisePersonalisation(nameNecklace, { name: "مریم", chain: "C45" }).ok).toBe(true);
    expect(normalisePersonalisation(nameNecklace, { name: "Amélie", chain: "C40" }).values.name).toBe("Amélie");
  });
  it("refuses unknown fields, wrong types, missing required values and out-of-list choices", () => {
    expect(normalisePersonalisation(nameNecklace, { name: "Ali", chain: "C40", price: 1 }).errors.price).toBe("Unknown field.");
    expect(normalisePersonalisation(nameNecklace, { name: 42, chain: "C40" }).errors.name).toBe("Invalid value.");
    expect(normalisePersonalisation(nameNecklace, { chain: "C40" }).errors.name).toMatch(/required/);
    expect(normalisePersonalisation(nameNecklace, { name: "Ali", chain: "C99" }).errors.chain).toMatch(/available options/);
    expect(normalisePersonalisation(nameNecklace, null).ok).toBe(false);
    expect(normalisePersonalisation(nameNecklace, ["x"]).ok).toBe(false);
  });
  it("refuses characters that cannot be made: digits, emoji, symbols, bidi overrides, zero-width, control", () => {
    for (const name of ["Ali1", "Ali😀", "Ali<b>", "Ali‮ilA", "A​li", "Ali\u0000", "Ali\n"]) {
      expect(normalisePersonalisation(nameNecklace, { name, chain: "C40" }).ok, JSON.stringify(name)).toBe(false);
    }
  });
  it("enforces length in characters (not bytes)", () => {
    expect(normalisePersonalisation(nameNecklace, { name: "A", chain: "C40" }).errors.name).toMatch(/at least 2/);
    expect(normalisePersonalisation(nameNecklace, { name: "Abcdefghijk", chain: "C40" }).errors.name).toMatch(/up to 10/);
    expect(normalisePersonalisation(nameNecklace, { name: "محمدعلیرضا", chain: "C40" }).ok).toBe(true); // 10 Arabic letters
  });
  it("letters and initials only from the confirmed list", () => {
    expect(normalisePersonalisation(letterDisc, { letter: "م" }).ok).toBe(true);
    expect(normalisePersonalisation(letterDisc, { letter: "ع" }).ok).toBe(false); // visible in a photo is not enough
    expect(normalisePersonalisation(letterDisc, { letter: "مم" }).ok).toBe(false);
    expect(normalisePersonalisation(initialsBand, { initials: "a&s" }).ok).toBe(false); // case matters: list is upper-case
    expect(normalisePersonalisation(initialsBand, { initials: "A & S" }).values.initials).toBe("AS");
    expect(normalisePersonalisation(initialsBand, { initials: "ASZ" }).errors.initials).toMatch(/exactly 2/);
    expect(normalisePersonalisation(initialsBand, { initials: "AX" }).ok).toBe(false);
  });
});

describe("server pricing and summaries", () => {
  it("prices from the definition only", () => {
    expect(pricePersonalisation(nameNecklace, { name: "Ali", chain: "C45" })).toEqual({ lines: [{ label: "Base", amount: 5000 }, { label: "Chain: 45 cm", amount: 300 }], total: 5300 });
    expect(pricePersonalisation(initialsBand, { initials: "AS", inside: "2026" }).total).toBe(6500);
    expect(pricePersonalisation(initialsBand, { initials: "AS" }).total).toBe(6000);
  });
  it("summaries and letter-by-letter workshop spelling", () => {
    expect(summarisePersonalisation(initialsBand, { initials: "AS", inside: "Forever 26" })).toEqual([["Initials", "A & S"], ["Inside engraving", "Forever 26"]]);
    expect(workshopSpelling("مریم")).toEqual(["م U+0645", "ر U+0631", "ی U+06CC", "م U+0645"]);
    expect(workshopSpelling("A B")).toEqual(["A U+0041", "(space)", "B U+0042"]);
  });
});

describe("trusted line build + checkout verification (M2.2 model)", () => {
  const built = buildTrustedPersonalisation(nameNecklace, { name: " Sara ", chain: "C45" });
  const line = built.ok ? built.line : null;

  it("builds the trusted metadata with a server price and a photo-sample (not a preview)", () => {
    expect(line).toMatchObject({ kind: "photo-personalised", product_id: "TEST-NAME-001", def_version: 1, values: { name: "Sara", chain: "C45" }, unit_price: 5300, preview: "photo-sample" });
  });
  it("drafts and invalid input are refused at build time", () => {
    expect(buildTrustedPersonalisation(draft, { name: "Sara", chain: "C40" })).toMatchObject({ ok: false });
    expect(buildTrustedPersonalisation(nameNecklace, { name: "S", chain: "C40" })).toMatchObject({ ok: false });
  });
  it("an untouched line verifies at checkout", () => {
    expect(verifyTrustedPersonalisation(nameNecklace, line, { unit_price: 5300, quantity: 1 })).toEqual({ ok: true });
  });
  it("object key order does not matter (databases re-order JSON keys), values still must match", () => {
    const b = buildTrustedPersonalisation(initialsBand, { initials: "AS", inside: "Forever" });
    if (!b.ok) throw new Error("build failed");
    const reordered = JSON.parse(JSON.stringify({ ...b.line, values: { inside: b.line.values.inside, initials: b.line.values.initials } }));
    expect(verifyTrustedPersonalisation(initialsBand, reordered, { unit_price: b.line.unit_price, quantity: 1 })).toEqual({ ok: true });
    expect(verifyTrustedPersonalisation(initialsBand, { ...reordered, values: { inside: "Forevar", initials: "AS" } }, { unit_price: b.line.unit_price, quantity: 1 }).ok).toBe(false);
  });

  it("every tampering or staleness refuses the order", () => {
    const cases: [string, unknown, { unit_price: number; quantity: number }, PhotoPersonalisationDef?][] = [
      ["lowered price on the line", line, { unit_price: 1, quantity: 1 }],
      ["quantity raised", line, { unit_price: 5300, quantity: 3 }],
      ["value altered", { ...line!, values: { name: "Zara", chain: "C45" } }, { unit_price: 5300, quantity: 1 }],
      ["cheaper chain swapped in", { ...line!, values: { name: "Sara", chain: "C40" } }, { unit_price: 5300, quantity: 1 }],
      ["summary altered", { ...line!, summary: [["Name", "Zara"]] }, { unit_price: 5300, quantity: 1 }],
      ["stored price lowered", { ...line!, unit_price: 100 }, { unit_price: 100, quantity: 1 }],
      ["preview claim altered", { ...line!, preview: "live-render" }, { unit_price: 5300, quantity: 1 }],
      ["missing data", null, { unit_price: 5300, quantity: 1 }],
      ["definition changed since adding", line, { unit_price: 5300, quantity: 1 }, { ...nameNecklace, version: 2 }],
      ["definition withdrawn to draft", line, { unit_price: 5300, quantity: 1 }, { ...nameNecklace, status: "draft" }],
      ["other product's definition", line, { unit_price: 5300, quantity: 1 }, { ...letterDisc, version: 1 }],
    ];
    for (const [label, stored, l, def] of cases) {
      const r = verifyTrustedPersonalisation(def ?? nameNecklace, stored, l);
      expect(r.ok, label).toBe(false);
    }
  });
});
