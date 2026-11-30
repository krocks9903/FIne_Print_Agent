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

/** Labeled driver's license. */
const DL_RE =
  /\b(?:driver'?s? license|dl(?:\s*number)?|lic(?:ense)?(?:\s*no\.?)?)\s*[:#]?\s*[A-Z0-9\-]{5,20}\b/gi;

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

function replaceAll(
  text: string,
  re: RegExp,
  kind: RedactionKind,
  counts: Map<RedactionKind, number>,
  test?: (match: string, offset: number, full: string) => boolean
): string {
  return text.replace(re, (match, offset: number) => {
    if (looksLikeMoneyAmount(match)) return match;
    if (test && !test(match, offset, text)) return match;
    bump(counts, kind);
    return PLACEHOLDER[kind];
  });
}

/**
 * Currency / money-loss amounts FinePrint must never scrub.
 * Shielded before PII rules run, then restored afterward.
 */
const MONEY_AMOUNT_RE =
  /\$\s?\d{1,3}(?:,\d{3})*(?:\.\d{1,2})?|\$\s?\d+(?:\.\d{1,2})?|\b\d{1,3}(?:,\d{3})+(?:\.\d{2})?\b|\b\d+\.\d{2}\b|\b\d+\s?%|\b\d+\s*(?:dollars?|usd)\b/gi;

const MONEY_SHIELD_PREFIX = "\uE000FP_MONEY_";
const MONEY_SHIELD_SUFFIX = "\uE001";

function shieldMoneyAmounts(input: string): { text: string; amounts: string[] } {
  const amounts: string[] = [];
  const text = input.replace(MONEY_AMOUNT_RE, (match) => {
    const i = amounts.length;
    amounts.push(match);
    return `${MONEY_SHIELD_PREFIX}${i}${MONEY_SHIELD_SUFFIX}`;
  });
  return { text, amounts };
}

function restoreMoneyAmounts(text: string, amounts: string[]): string {
  return text.replace(
    new RegExp(`${MONEY_SHIELD_PREFIX}(\\d+)${MONEY_SHIELD_SUFFIX}`, "g"),
    (_m, idx: string) => amounts[Number(idx)] ?? _m
  );
}

/**
 * Replace sensitive identifiers with stable placeholders.
 * Safe to run multiple times (placeholders are not re-matched).
 * Dollar amounts, percentages, and "N dollars" are always preserved.
 */
export function redactSensitiveText(input: string): RedactionResult {
  if (!input) return { text: input, hits: [], redacted: 0 };
  const counts = new Map<RedactionKind, number>();
  const shielded = shieldMoneyAmounts(input);
  let text = shielded.text;

  // Labeled forms first (high confidence).
  text = replaceAll(text, SSN_LABELED_RE, "ssn", counts);
  text = replaceAll(text, EIN_RE, "ein", counts);
  text = replaceAll(text, EMAIL_RE, "email", counts);
  text = replaceAll(text, DOB_RE, "dob", counts);
  text = replaceAll(text, PASSPORT_RE, "passport", counts);
  text = replaceAll(text, DL_RE, "drivers_license", counts);
  text = replaceAll(text, BANK_RE, "bank_account", counts);
  text = replaceAll(text, CARD_LABELED_RE, "card", counts, (m) => {
    const digits = m.replace(/\D/g, "");
    return digits.length >= 13 && luhnOk(digits);
  });

  // Unlabeled dashed SSN — skip fee schedules, order ids, and money context.
  text = replaceAll(text, SSN_UNLABELED_RE, "ssn", counts, (_m, offset, full) => {
    const left = leftContext(full, offset);
    return !(MONEY_CONTEXT_RE.test(left) || ID_CONTEXT_RE.test(left));
  });

  // Formatted phones: only skip invoice/order-style left context, not "rent"
  // in the same paragraph (landlords put phones next to rent all the time).
  text = replaceAll(text, PHONE_RE, "phone", counts, (m, offset, full) => {
    if (m.includes(".")) return false; // glued decimals, not a phone
    const digits = m.replace(/\D/g, "");
    if (!(digits.length === 10 || digits.length === 11)) return false;
    return !ID_CONTEXT_RE.test(leftContext(full, offset));
  });

  // Grouped cards: skip lease/member ID context; still redact next to rent.
  text = replaceAll(text, CARD_GROUPED_RE, "card", counts, (m, offset, full) => {
    const digits = m.replace(/\D/g, "");
    if (digits.length < 13 || !luhnOk(digits)) return false;
    return !ID_CONTEXT_RE.test(leftContext(full, offset));
  });

  text = restoreMoneyAmounts(text, shielded.amounts);

  const hits: RedactionHit[] = [...counts.entries()].map(([kind, count]) => ({
    kind,
    count,
  }));
  const redacted = hits.reduce((n, h) => n + h.count, 0);
  return { text, hits, redacted };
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
