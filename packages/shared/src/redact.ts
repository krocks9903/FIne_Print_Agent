/**
 * Redact common PII identifiers from untrusted document text.
 *
 * Intentionally leaves rent, fees, deposits, notice windows, and other
 * money-loss amounts alone — those are FinePrint product signal, not secrets.
 */

export type RedactionKind =
  | "ssn"
  | "email"
  | "phone"
  | "card"
  | "bank_account"
  | "dob"
  | "passport"
  | "drivers_license"
  | "ein";

export interface RedactionHit {
  kind: RedactionKind;
  count: number;
}

export interface RedactionResult {
  text: string;
  hits: RedactionHit[];
  /** Total replacements across all kinds. */
  redacted: number;
}

const PLACEHOLDER: Record<RedactionKind, string> = {
  ssn: "[REDACTED_SSN]",
  email: "[REDACTED_EMAIL]",
  phone: "[REDACTED_PHONE]",
  card: "[REDACTED_CARD]",
  bank_account: "[REDACTED_ACCOUNT]",
  dob: "[REDACTED_DOB]",
  passport: "[REDACTED_PASSPORT]",
  drivers_license: "[REDACTED_DL]",
  ein: "[REDACTED_EIN]",
};

/**
 * Words that mean the nearby digits are lease / money signal (keep them).
 * Applied as a left-context check before redacting unlabeled digit patterns.
 */
const MONEY_CONTEXT_RE =
  /\b(?:rent|fee|fees|deposit|retainer|payment|payments|amount|amounts|balance|price|cost|costs|due|owe|owes|payable|invoice|receipt|total|subtotal|credit|debit|charge|charges|penalty|penalties|damages|premium|premiums|salary|wage|wages|compensation|budget|escrow|consideration|dollars?|usd|eur|gbp)\b/i;

/** Left-context that means an ID / order code, not an SSN or phone. */
const ID_CONTEXT_RE =
  /\b(?:order|confirmation|confirm|ref(?:erence)?|ticket|case|file|member|lease\s*id|parcel|folio|policy|claim|tracking|sku|po|invoice\s*#?|work\s*order|schedule|fee\s*schedule|code)\b/i;

/** Labeled SSN / ITIN (with or without separators). */
const SSN_LABELED_RE =
  /\b(?:SSN|ITIN|social\s*security(?:\s*number)?)\s*[:#]?\s*\d{3}[-\s]?\d{2}[-\s]?\d{4}\b/gi;

/** Unlabeled dashed/spaced SSN shape — only kept if context looks like PII, not fees. */
const SSN_UNLABELED_RE = /\b\d{3}[-\s]\d{2}[-\s]\d{4}\b/g;

/** Email addresses. */
const EMAIL_RE =
  /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi;

/**
 * US phones that look intentionally formatted (+1, parens, or separators).
 * Bare 10-digit runs (invoice / confirmation / glued amounts) are NOT matched.
 */
const PHONE_RE =
  /(?<!\d)(?:\+1[\s.-]*|1[\s.-]+)?(?:\(\d{3}\)[\s.-]*|\d{3}[\s.-]+)\d{3}[\s.-]*\d{4}(?!\d)/g;

/** Labeled date of birth. */
const DOB_RE =
  /\b(?:DOB|D\.O\.B\.|date of birth|birth ?date)\s*[:#]?\s*\d{1,2}[\/\-]\d{1,2}[\/\-]\d{2,4}\b/gi;

/** Labeled passport numbers. */
const PASSPORT_RE =
  /\b(?:passport)\s*(?:number|no\.?|#)?\s*[:#]?\s*[A-Z0-9]{6,12}\b/gi;

/**
 * Labeled driver's license: "Driver's License: S123-456", "DL# A1234567", "License No. 12345".
 * The label must be a real license label ("license" alone needs number/no./#) and the ID must contain
 * a digit, so ordinary lease words ("license plate", "licensed", "licensing", "license granted") stay.
 */
const DL_NUM = String.raw`(?:\s*(?:number|num\.?|no\.?|#))`;
const DL_RE = new RegExp(
  String.raw`\b(?:driver[’']?s?\s+licen[cs]e${DL_NUM}?|d\.?l\.?${DL_NUM}?|lic(?:en[cs]e|\.)?${DL_NUM})` +
    String.raw`(?![a-z])\s*[:#]?\s*(?=[a-z0-9-]*\d)[a-z0-9][a-z0-9-]{4,19}\b`,
  "gi"
);

/**
 * Bank identifiers. "routing"/"aba" are specific enough alone; bare "account"
 * requires number/# so "escrow account 250000" (a deposit) is not eaten.
 */
const BANK_RE =
  /\b(?:(?:routing|aba)(?:\s*(?:number|no\.?|#))?|(?:account|acct\.?|a\/c)\s*(?:number|no\.?|#))\s*[:#]?\s*\d{6,17}\b/gi;

/**
 * Employer EIN only — avoid bare "tax ID" which catches property-tax IDs
 * and other money-adjacent identifiers in leases.
 */
const EIN_RE =
  /\b(?:EIN|employer\s*identification(?:\s*number)?|federal\s*tax\s*id(?:\s*number)?)\s*[:#]?\s*\d{2}-?\d{7}\b/gi;

/**
 * Payment cards: labeled (allowing short filler like "on file"), or clearly
 * grouped 4-4-4-4. Bare 13–19 digit runs are left alone — often lease/member IDs.
 */
const CARD_LABELED_RE =
  /\b(?:(?:card(?:\s*(?:number|no\.?|#|on\s+file)?)?)|visa|master\s*card|mastercard|amex|american\s*express|cvv|cvc)\s*[:#]?\s*(?:\d[ -]*?){13,19}\b/gi;

const CARD_GROUPED_RE =
  /\b\d{4}(?:[ -]\d{4}){3}(?:[ -]\d{1,3})?\b/g;

function luhnOk(digits: string): boolean {
  if (digits.length < 13 || digits.length > 19) return false;
  let sum = 0;
  let alt = false;
  for (let i = digits.length - 1; i >= 0; i--) {
    let n = Number(digits[i]);
    if (alt) {
      n *= 2;
      if (n > 9) n -= 9;
    }
    sum += n;
    alt = !alt;
  }
  return sum % 10 === 0;
}

function bump(counts: Map<RedactionKind, number>, kind: RedactionKind, n = 1) {
  counts.set(kind, (counts.get(kind) ?? 0) + n);
}

/** True when the match itself is (or is mostly) a currency amount. */
function looksLikeMoneyAmount(match: string): boolean {
  const t = match.trim();
  if (/^\$/.test(t)) return true;
  // 1,234.56 / 1234.56 / 1,234
  if (/^\d{1,3}(?:,\d{3})+(?:\.\d{2})?$/.test(t)) return true;
  if (/^\d+\.\d{2}$/.test(t)) return true;
  return false;
}

/** Peek ~40 chars before a match for money / ID context. */
function leftContext(full: string, index: number, span = 40): string {
  return full.slice(Math.max(0, index - span), index);
}

/** Currency, percentages and amounts written as "N dollars" are protected before PII matching. */
const MONEY_AMOUNT_RE =
  /\$\s*(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d{1,2})?|\b\d{1,3}(?:,\d{3})+(?:\.\d{2})?\b|\b\d+\.\d{2}\b|\b\d+\s?%|\b\d+\s*(?:dollars?|usd)\b/gi;

interface Rule {
  kind: RedactionKind;
  re: RegExp;
  accept?: (match: string, offset: number, text: string) => boolean;
}

const RULES: Rule[] = [
  { kind: "ssn", re: SSN_LABELED_RE },
  { kind: "ein", re: EIN_RE },
  { kind: "email", re: EMAIL_RE },
  { kind: "dob", re: DOB_RE },
  { kind: "passport", re: PASSPORT_RE },
  { kind: "drivers_license", re: DL_RE },
  { kind: "bank_account", re: BANK_RE },
  { kind: "card", re: CARD_LABELED_RE, accept: (match) => luhnOk(match.replace(/\D/g, "")) },
  {
    kind: "ssn",
    re: SSN_UNLABELED_RE,
    accept: (_match, offset, text) => {
      const left = leftContext(text, offset);
      return !(MONEY_CONTEXT_RE.test(left) || ID_CONTEXT_RE.test(left));
    },
  },
  {
    kind: "phone",
    re: PHONE_RE,
    accept: (match, offset, text) => {
      if (match.includes(".")) return false; // Decimal amounts can be joined in extracted PDFs.
      const digits = match.replace(/\D/g, "");
      return (digits.length === 10 || digits.length === 11) && !ID_CONTEXT_RE.test(leftContext(text, offset));
    },
  },
  {
    kind: "card",
    re: CARD_GROUPED_RE,
    accept: (match, offset, text) =>
      luhnOk(match.replace(/\D/g, "")) && !ID_CONTEXT_RE.test(leftContext(text, offset)),
  },
];

export interface SensitiveSpan {
  kind: RedactionKind;
  /** Character range in the original input, with an exclusive end. */
  start: number;
  end: number;
}

// The mask keeps character offsets intact for redaction boxes in the PDF and OCR views.
const mask = (match: string) => "\uE000".repeat(match.length);

export function findSensitiveSpans(input: string): SensitiveSpan[] {
  const spans: SensitiveSpan[] = [];
  let searchable = input.replace(MONEY_AMOUNT_RE, mask);
  for (const { kind, re, accept } of RULES) {
    let from = 0;
    const masked: string[] = [];
    for (const match of searchable.matchAll(re)) {
      const value = match[0];
      const start = match.index;
      if (looksLikeMoneyAmount(value) || (accept && !accept(value, start, searchable))) continue;
      const end = start + value.length;
      spans.push({ kind, start, end });
      masked.push(searchable.slice(from, start), mask(value));
      from = end;
    }
    if (masked.length) searchable = masked.join("") + searchable.slice(from);
  }
  return spans.sort((a, b) => a.start - b.start);
}

/** Replace the same sensitive spans the PDF viewer covers with stable placeholders. */
export function redactSensitiveText(input: string): RedactionResult {
  const spans = findSensitiveSpans(input);
  if (!spans.length) return { text: input, hits: [], redacted: 0 };
  const counts = new Map<RedactionKind, number>();
  const parts: string[] = [];
  let from = 0;
  for (const { kind, start, end } of spans) {
    parts.push(input.slice(from, start), PLACEHOLDER[kind]);
    bump(counts, kind);
    from = end;
  }
  parts.push(input.slice(from));
  const hits = [...counts.entries()].map(([kind, count]) => ({ kind, count }));
  return { text: parts.join(""), hits, redacted: spans.length };
}

/** Redact every page’s text in place-safe copies. */
export function redactDocumentPages<T extends { page: number; text: string }>(
  pages: T[]
): {
  pages: T[];
  redacted: number;
  hits: RedactionHit[];
} {
  const merged = new Map<RedactionKind, number>();
  let total = 0;
  const out = pages.map((p) => {
    const r = redactSensitiveText(p.text);
    total += r.redacted;
    for (const h of r.hits) bump(merged, h.kind, h.count);
    return { ...p, text: r.text };
  });
  return {
    pages: out,
    redacted: total,
    hits: [...merged.entries()].map(([kind, count]) => ({ kind, count })),
  };
}

/** Redact quote / plain-English fields on findings (defense in depth). */
export function redactFindingFields<T extends { quote?: string; plain_english?: string }>(
  finding: T
): T {
  const quote = finding.quote
    ? redactSensitiveText(finding.quote).text
    : finding.quote;
  const plain_english = finding.plain_english
    ? redactSensitiveText(finding.plain_english).text
    : finding.plain_english;
  return { ...finding, quote, plain_english };
}

/** Redact title / quote / notes on calendar or reminder payloads. */
export function redactCalendarFields<
  T extends { title?: string; quote?: string; notes?: string },
>(event: T): T {
  return {
    ...event,
    title: event.title ? redactSensitiveText(event.title).text : event.title,
    quote: event.quote ? redactSensitiveText(event.quote).text : event.quote,
    notes: event.notes ? redactSensitiveText(event.notes).text : event.notes,
  };
}
