/**
 * Photo-based personalisation (kind B): reusable, server-trusted option model for products whose
 * photos show a sample (a name, initials, a letter, an engraving) but which have NO layered artwork
 * for a live preview. Nothing here renders or fakes a preview: the product photo is a sample only.
 *
 * A definition is SELLABLE only when its status is "confirmed" with evidence (who/when/reference)
 * from the client. Visible letters or names in photos are never treated as supported options.
 *
 * Security model (same as M2.2 for designer lines):
 * - the browser sends raw values only; the server normalises and validates them with
 *   `normalisePersonalisation`, prices them with `pricePersonalisation`, and writes the trusted line
 *   metadata with `buildTrustedPersonalisation` (quantity 1);
 * - at checkout the server rebuilds the line from the stored raw values and the CURRENT definition
 *   with `verifyTrustedPersonalisation`; any difference in values, price, definition version or
 *   quantity refuses the order.
 */

export interface PersonalisationEvidence {
  by: string;
  date: string; // YYYY-MM-DD
  reference: string;
}
export type TextScript = "latin" | "arabic" | "latin-or-arabic";

interface FieldBase {
  key: string; // [a-z][a-z0-9_]{0,31}
  label: string;
  required?: boolean;
  price?: number; // surcharge (PKR, whole units) when filled in / chosen
}
export interface TextField extends FieldBase {
  kind: "text"; // names, words
  script: TextScript;
  minLength?: number;
  maxLength: number; // counted in characters (code points after normalisation)
  allowDigits?: boolean;
  allowSpaces?: boolean;
}
export interface LetterField extends FieldBase {
  kind: "letter"; // one letter / initial from a confirmed list
  letters: string[];
}
export interface InitialsField extends FieldBase {
  kind: "initials"; // several letters from a confirmed list, e.g. "A&S"
  letters: string[];
  count: number; // exact number of letters
  separator?: string; // shown between letters in summaries only
}
export interface EngravingField extends FieldBase {
  kind: "engraving";
  script: TextScript;
  maxLength: number;
  allowDigits?: boolean;
}
export interface ChoiceField extends FieldBase {
  kind: "choice"; // e.g. a charm or chain option, only when supported
  options: { code: string; name: string; price?: number }[];
}
export type PersonalisationField = TextField | LetterField | InitialsField | EngravingField | ChoiceField;

export interface PhotoPersonalisationDef {
  productId: string; // GS id (or style code)
  version: number; // bump on every change; stored on each cart line
  status: "draft" | "confirmed";
  evidence?: PersonalisationEvidence;
  basePrice: number; // PKR, whole units
  fields: PersonalisationField[];
}

export interface DefIssue {
  field: string;
  message: string;
}

const KEY_RE = /^[a-z][a-z0-9_]{0,31}$/;
const MAX_TEXT = 60;
const isInt = (n: unknown): n is number => typeof n === "number" && Number.isInteger(n) && n >= 0 && n <= 10_000_000;
const validEvidence = (e: PersonalisationEvidence | undefined) =>
  !!e && typeof e.by === "string" && e.by.trim().length > 1 && /^\d{4}-\d{2}-\d{2}$/.test(e.date ?? "") && typeof e.reference === "string" && e.reference.trim().length > 3;

/** Structural checks; a definition with issues must never be used. */
export function validatePersonalisationDef(def: PhotoPersonalisationDef): DefIssue[] {
  const issues: DefIssue[] = [];
  const err = (field: string, message: string) => issues.push({ field, message });
  if (!def || typeof def !== "object") return [{ field: "(root)", message: "Definition must be an object." }];
  if (!/^[A-Z0-9-]{3,20}$/.test(def.productId ?? "")) err("productId", "Use a GS id or style code.");
  if (!Number.isInteger(def.version) || def.version < 1) err("version", "Version must be a positive whole number.");
  if (def.status !== "draft" && def.status !== "confirmed") err("status", "Status must be draft or confirmed.");
  if (def.status === "confirmed" && !validEvidence(def.evidence)) err("evidence", "A confirmed definition needs evidence (by, date, reference).");
  if (!isInt(def.basePrice)) err("basePrice", "Base price must be a whole, non-negative number.");
  if (!Array.isArray(def.fields) || def.fields.length === 0) err("fields", "At least one field is required.");
  const keys = new Set<string>();
  for (const [i, f] of (def.fields ?? []).entries()) {
    const at = `fields[${i}]`;
    if (!KEY_RE.test(f.key ?? "")) err(`${at}.key`, "Invalid key.");
    if (keys.has(f.key)) err(`${at}.key`, `Duplicate key ${f.key}.`);
    keys.add(f.key);
    if (typeof f.label !== "string" || !f.label.trim()) err(`${at}.label`, "Label required.");
    if (f.price !== undefined && !isInt(f.price)) err(`${at}.price`, "Price must be a whole, non-negative number.");
    if (f.kind === "text" || f.kind === "engraving") {
      if (!["latin", "arabic", "latin-or-arabic"].includes(f.script)) err(`${at}.script`, "Unknown script.");
      if (!Number.isInteger(f.maxLength) || f.maxLength < 1 || f.maxLength > MAX_TEXT) err(`${at}.maxLength`, `maxLength must be 1-${MAX_TEXT}.`);
      if (f.kind === "text" && f.minLength !== undefined && (!Number.isInteger(f.minLength) || f.minLength < 1 || f.minLength > f.maxLength)) err(`${at}.minLength`, "minLength must be 1..maxLength.");
    } else if (f.kind === "letter" || f.kind === "initials") {
      if (!Array.isArray(f.letters) || f.letters.length === 0) err(`${at}.letters`, "List the confirmed letters.");
      else if (f.letters.some((l) => typeof l !== "string" || Array.from(l.normalize("NFC")).length !== 1)) err(`${at}.letters`, "Each entry must be exactly one letter.");
      else if (new Set(f.letters.map((l) => l.normalize("NFC"))).size !== f.letters.length) err(`${at}.letters`, "Duplicate letters.");
      if (f.kind === "initials" && (!Number.isInteger(f.count) || f.count < 1 || f.count > 4)) err(`${at}.count`, "count must be 1-4.");
    } else if (f.kind === "choice") {
      if (!Array.isArray(f.options) || f.options.length === 0) err(`${at}.options`, "List the supported options.");
      const codes = new Set<string>();
      for (const o of f.options ?? []) {
        if (!/^[A-Z0-9_-]{1,20}$/.test(o.code ?? "") || codes.has(o.code)) err(`${at}.options`, `Invalid or duplicate code ${o.code}.`);
        codes.add(o.code);
        if (o.price !== undefined && !isInt(o.price)) err(`${at}.options`, `Invalid price for ${o.code}.`);
      }
    } else {
      err(`${at}.kind`, "Unknown field kind.");
    }
  }
  return issues;
}

/** Sellable = structurally valid AND client-confirmed with evidence. Drafts are for UI/test work only. */
export function isSellable(def: PhotoPersonalisationDef): boolean {
  return def.status === "confirmed" && validatePersonalisationDef(def).length === 0;
}

// ---------------------------------------------------------------- text rules

// Control characters, bidi overrides / isolates, zero-width characters (except ZWNJ/ZWJ inside Arabic), BOM.
const FORBIDDEN = /[\u0000-\u001f\u007f-\u009f​‎‏‪-‮⁠-⁩﻿]/;
const LATIN = /^[A-Za-zÀ-ÿĀ-ſ]$/;
const ARABIC = /^[ء-يٱ-ۓەۺ-ۿ‌]$/; // letters incl. Urdu/Persian forms, ZWNJ
const DIGIT = /^[0-9٠-٩۰-۹]$/;

function allowedChar(ch: string, script: TextScript, digits: boolean, spaces: boolean): boolean {
  if (ch === " ") return spaces;
  if (digits && DIGIT.test(ch)) return true;
  if (script !== "arabic" && LATIN.test(ch)) return true;
  if (script !== "latin" && ARABIC.test(ch)) return true;
  return false;
}

/** NFC, trim, collapse inner whitespace. */
export const cleanText = (raw: string) => raw.normalize("NFC").trim().replace(/\s+/g, " ");

export type PersonalisationValues = Record<string, string>;
export interface NormaliseResult {
  ok: boolean;
  values: PersonalisationValues; // normalised; only defined keys
  errors: Record<string, string>;
}

/**
 * Trusted server-side validation of browser input. Unknown keys, wrong types, forbidden or
 * out-of-script characters, wrong lengths and values outside the confirmed lists are refused.
 */
export function normalisePersonalisation(def: PhotoPersonalisationDef, raw: unknown): NormaliseResult {
  const errors: Record<string, string> = {};
  const values: PersonalisationValues = {};
  const input = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : null;
  if (!input) return { ok: false, values, errors: { "(root)": "Personalisation must be an object." } };
  for (const k of Object.keys(input)) if (!def.fields.some((f) => f.key === k)) errors[k] = "Unknown field.";
  for (const f of def.fields) {
    const v = input[f.key];
    if (v === undefined || v === null || v === "") {
      if (f.required) errors[f.key] = `${f.label} is required.`;
      continue;
    }
    if (typeof v !== "string" || v.length > 400) {
      errors[f.key] = "Invalid value.";
      continue;
    }
    if (FORBIDDEN.test(v)) {
      errors[f.key] = "Contains characters that cannot be made.";
      continue;
    }
    if (f.kind === "text" || f.kind === "engraving") {
      const t = cleanText(v);
      const chars = Array.from(t);
      const spaces = f.kind === "engraving" ? true : f.allowSpaces !== false;
      const bad = chars.find((ch) => !allowedChar(ch, f.script, !!f.allowDigits, spaces));
      if (bad) errors[f.key] = `"${bad}" is not available for ${f.label.toLowerCase()}.`;
      else if (chars.length > f.maxLength) errors[f.key] = `${f.label}: up to ${f.maxLength} characters.`;
      else if (f.kind === "text" && f.minLength && chars.filter((c) => c !== " ").length < f.minLength) errors[f.key] = `${f.label}: at least ${f.minLength} characters.`;
      else if (!t.replace(/ /g, "")) errors[f.key] = `${f.label} is empty.`;
      else values[f.key] = t;
    } else if (f.kind === "letter") {
      const t = v.normalize("NFC").trim();
      if (!f.letters.map((l) => l.normalize("NFC")).includes(t)) errors[f.key] = `${f.label}: choose one of the available letters.`;
      else values[f.key] = t;
    } else if (f.kind === "initials") {
      const letters = Array.from(v.normalize("NFC").replace(/[\s&.\-+]/g, ""));
      const allowed = f.letters.map((l) => l.normalize("NFC"));
      if (letters.length !== f.count) errors[f.key] = `${f.label}: exactly ${f.count} letters.`;
      else if (letters.some((l) => !allowed.includes(l))) errors[f.key] = `${f.label}: choose from the available letters.`;
      else values[f.key] = letters.join("");
    } else if (f.kind === "choice") {
      if (!f.options.some((o) => o.code === v)) errors[f.key] = `${f.label}: choose one of the available options.`;
      else values[f.key] = v;
    }
  }
  return { ok: Object.keys(errors).length === 0, values: Object.keys(errors).length ? {} : values, errors };
}

/** Server price for normalised values (whole PKR units). */
export function pricePersonalisation(def: PhotoPersonalisationDef, values: PersonalisationValues): { lines: { label: string; amount: number }[]; total: number } {
  const lines = [{ label: "Base", amount: def.basePrice }];
  for (const f of def.fields) {
    const v = values[f.key];
    if (v === undefined) continue;
    if (f.kind === "choice") {
      const o = f.options.find((x) => x.code === v);
      const amt = (o?.price ?? 0) + (f.price ?? 0);
      if (amt) lines.push({ label: `${f.label}: ${o?.name ?? v}`, amount: amt });
    } else if (f.price) lines.push({ label: f.label, amount: f.price });
  }
  return { lines, total: lines.reduce((s, l) => s + l.amount, 0) };
}

/** Customer/workshop summary; initials shown with the separator, text spelled exactly as stored. */
export function summarisePersonalisation(def: PhotoPersonalisationDef, values: PersonalisationValues): [string, string][] {
  const out: [string, string][] = [];
  for (const f of def.fields) {
    const v = values[f.key];
    if (v === undefined) continue;
    if (f.kind === "initials") out.push([f.label, Array.from(v).join(f.separator ?? " ")]);
    else if (f.kind === "choice") out.push([f.label, f.options.find((o) => o.code === v)?.name ?? v]);
    else out.push([f.label, v]);
  }
  return out;
}

/** Letter-by-letter spelling for the workshop sheet (no visual proof exists for this kind). */
export function workshopSpelling(text: string): string[] {
  return Array.from(text).map((ch) => (ch === " " ? "(space)" : `${ch} U+${ch.codePointAt(0)!.toString(16).toUpperCase().padStart(4, "0")}`));
}

// ---------------------------------------------------------------- trusted line metadata

export interface TrustedPersonalisation {
  kind: "photo-personalised";
  product_id: string;
  def_version: number;
  values: PersonalisationValues; // normalised
  summary: [string, string][];
  price_lines: { label: string; amount: number }[];
  unit_price: number;
  preview: "photo-sample"; // never a rendered preview
}

export type BuildResult = { ok: true; line: TrustedPersonalisation } | { ok: false; errors: Record<string, string> };

/** Server-side: validate + price raw browser input and produce the trusted line metadata (qty 1). */
export function buildTrustedPersonalisation(def: PhotoPersonalisationDef, raw: unknown): BuildResult {
  if (!isSellable(def)) return { ok: false, errors: { "(definition)": "This product's personalisation options are not confirmed yet." } };
  const n = normalisePersonalisation(def, raw);
  if (!n.ok) return { ok: false, errors: n.errors };
  const price = pricePersonalisation(def, n.values);
  return {
    ok: true,
    line: { kind: "photo-personalised", product_id: def.productId, def_version: def.version, values: n.values, summary: summarisePersonalisation(def, n.values), price_lines: price.lines, unit_price: price.total, preview: "photo-sample" },
  };
}

/**
 * Checkout re-check (inside the cart lock): rebuild from the stored values and the CURRENT
 * definition; everything must match exactly, otherwise the order is refused.
 */
export function verifyTrustedPersonalisation(def: PhotoPersonalisationDef, stored: unknown, line: { unit_price: number; quantity: number }): { ok: true } | { ok: false; reason: string } {
  const s = stored as Partial<TrustedPersonalisation> | null;
  if (!s || s.kind !== "photo-personalised") return { ok: false, reason: "missing personalisation data" };
  if (line.quantity !== 1) return { ok: false, reason: "quantity must be 1" };
  if (s.product_id !== def.productId) return { ok: false, reason: "product mismatch" };
  if (s.def_version !== def.version) return { ok: false, reason: "options changed since the item was added" };
  const rebuilt = buildTrustedPersonalisation(def, s.values ?? {});
  if (!rebuilt.ok) return { ok: false, reason: "stored values are no longer valid" };
  // Key order is not significant (databases such as Postgres jsonb re-order object keys); array order is.
  const sortKeys = (v: unknown): unknown =>
    Array.isArray(v) ? v.map(sortKeys) : v && typeof v === "object" ? Object.fromEntries(Object.keys(v as object).sort().map((k) => [k, sortKeys((v as Record<string, unknown>)[k])])) : v;
  const canon = (v: unknown) => JSON.stringify(sortKeys(v));
  if (canon(rebuilt.line.values) !== canon(s.values)) return { ok: false, reason: "values were altered" };
  if (canon(rebuilt.line.summary) !== canon(s.summary) || canon(rebuilt.line.price_lines) !== canon(s.price_lines)) return { ok: false, reason: "summary or price lines were altered" };
  if (rebuilt.line.unit_price !== s.unit_price || Number(line.unit_price) !== rebuilt.line.unit_price) return { ok: false, reason: "price mismatch" };
  if (s.preview !== "photo-sample") return { ok: false, reason: "preview claim altered" };
  return { ok: true };
}

/** Exact text the workshop must make (text, letters, initials, engraving) - for the sheet's letter-by-letter check. */
export function photoEngravingLines(def: PhotoPersonalisationDef, values: PersonalisationValues): [string, string][] {
  return def.fields
    .filter((f) => f.kind !== "choice" && values[f.key] !== undefined)
    .map((f) => [f.label, f.kind === "initials" ? Array.from(values[f.key]!).join(f.separator ?? " ") : values[f.key]!] as [string, string]);
}

/** Public view of a definition for the storefront (no evidence details). */
export function publicPersonalisationDef(def: PhotoPersonalisationDef) {
  return { productId: def.productId, version: def.version, status: def.status, basePrice: def.basePrice, fields: def.fields };
}
