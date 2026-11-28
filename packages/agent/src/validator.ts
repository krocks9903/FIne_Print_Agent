/**
 * Citation grounding — deterministic hallucination brake.
 * Every user-facing finding must pass this check.
 */

import type { DocumentPage, DroppedQuote, RiskFinding } from "@fineprint/shared";
import { cleanText, isUnreadablePage, letterShare } from "@fineprint/mcp-document";

export function normalizeWhitespace(s: string): string {
  return s.replace(/\s+/g, " ").trim().toLowerCase();
}

export interface CitationCheck {
  kept: RiskFinding[];
  dropped: DroppedQuote[];
  /** The refused findings themselves, in `dropped` order, so the Extractor can ask for a re-quote. */
  rejected: RiskFinding[];
  /** Kept findings whose plain_english named an amount the quote does not contain (explanation replaced). */
  explanationsReset: number;
  /** Kept findings whose quote was found verbatim on a different page than the model stated. */
  pagesRepaired: number;
}

/**
 * Typographic look-alikes folded to ASCII before matching: non-breaking and en/em dashes, minus,
 * curly quotes and primes. Every replacement is one character for one, so offsets into the folded
 * text still point at the same place in the document's own text.
 */
export function foldTypography(s: string): string {
  return s
    .replace(/[‐-―−﹘﹣－]/g, "-")
    .replace(/[‘’‚‛′＇]/g, "'")
    .replace(/[“”„‟″＂]/g, '"');
}

/** Dollar amounts and percentages, normalized ("$1,000.00" -> "$1000", "18 %" -> "18%"). */
function amountsIn(s: string): string[] {
  const out: string[] = [];
  for (const m of s.matchAll(/\$\s?(\d[\d,]*(?:\.\d+)?)|(\d+(?:\.\d+)?)\s?%/g)) {
    if (m[1]) out.push(`$${m[1].replace(/,/g, "").replace(/\.0+$/, "")}`);
    else out.push(`${m[2]}%`);
  }
  return out;
}

/** True when plain_english states an amount the quote does not contain. */
export function explanationAddsAmount(plain: string, quote: string): boolean {
  const inQuote = new Set(amountsIn(quote));
  return amountsIn(plain).some((a) => !inQuote.has(a));
}

export const NEUTRAL_EXPLANATION = "This clause can cost you money. Read the quoted text for the exact terms.";

/**
 * Returns findings that are grounded in page text.
 * Ungrounded quotes are dropped from the user list (fail closed).
 */
export function validateCitations(
  findings: RiskFinding[],
  pages: DocumentPage[]
): RiskFinding[] {
  return validateCitationsDetailed(findings, pages).kept;
}

/** Same checks as validateCitations, but also reports every dropped quote and why. */
export function validateCitationsDetailed(
  findings: RiskFinding[],
  pages: DocumentPage[]
): CitationCheck {
  // The model only sees cleaned text (symbol garbage removed), so compare against the same.
  // Pages whose fonts can't be decoded are never a valid citation source.
  const byPage = new Map<number, string>();
  for (const p of pages) {
    if (isUnreadablePage(p.text)) continue;
    byPage.set(p.page, collapseWhitespace(cleanText(p.text)));
  }

  const grounded: RiskFinding[] = [];
  const dropped: DroppedQuote[] = [];
  const rejected: RiskFinding[] = [];
  let explanationsReset = 0;
  let pagesRepaired = 0;
  for (const f of findings) {
    const drop = (reason: string) => {
      dropped.push({ quote: f.quote ?? "", page: f.page, reason });
      rejected.push(f);
    };
    const quote = foldTypography(normalizeWhitespace(cleanText(f.quote ?? "")));
    if (!quote || quote.length < 8 || quote.length > MAX_QUOTE_CHARS) {
      drop("quote length out of range");
      continue;
    }
    // Digits are neutral: short fee lines ("card fee: $10.00") are mostly numbers, not garbled glyphs.
    if (letterShare(quote.replace(/\d/g, "")) < 0.6) {
      drop("quote is mostly symbols");
      continue;
    }
    const stated = byPage.get(f.page);
    let page = f.page;
    let found = stated ? locateQuote(quote, stated) : null;
    if (!found || !found.onBoundary) {
      // Page repair: models sometimes cite a section or paragraph number as the page ("paragraph 18"
      // of a 15-page lease). A quote that sits verbatim on exactly one other page is kept there.
      const elsewhere = [...byPage]
        .filter(([n]) => n !== f.page)
        .map(([n, text]) => ({ n, hit: locateQuote(quote, text) }))
        .filter((x) => x.hit?.onBoundary);
      if (elsewhere.length === 1) {
        page = elsewhere[0].n;
        found = elsewhere[0].hit;
        pagesRepaired++;
      }
    }
    if (!found) {
      drop(stated ? "not in document" : "page missing or unreadable");
      continue;
    }
    if (!found.onBoundary) {
      drop("quote starts or ends mid-word");
      continue;
    }
    // The quote is real, but the explanation must not add a fee or rate the quote never states.
    let plain = f.plain_english;
    if (explanationAddsAmount(plain, found.exact)) {
      plain = NEUTRAL_EXPLANATION;
      explanationsReset++;
    }
    grounded.push({ ...f, page, quote: found.exact, plain_english: plain, grounded: true });
  }
  return { kept: grounded, dropped, rejected, explanationsReset, pagesRepaired };
}

/**
 * Finds a folded, lower-cased quote in a page's text. Returns the document's own text for the
 * match (not the model's rendition of it) and whether it starts and ends on word boundaries.
 */
function locateQuote(
  quote: string,
  pageText: string
): { exact: string; onBoundary: boolean } | null {
  // Folding is one-for-one, so a match in the folded text maps back to the same span of pageText.
  const pageLower = foldTypography(pageText.toLowerCase());
  let q = quote;
  let start = pageLower.indexOf(q);
  if (start < 0) {
    // Models often close a clause with punctuation the PDF lacks ("FEE: $150.00."); dropping it adds nothing.
    const trimmed = q.replace(/[.,;:]+$/, "");
    if (trimmed.length >= 8) {
      start = pageLower.indexOf(trimmed);
      if (start >= 0) q = trimmed;
    }
  }
  if (start < 0) return null;
  const end = start + q.length;
  const exact = pageLower.length === pageText.length ? pageText.slice(start, end) : q;
  return { exact, onBoundary: onWordBoundary(pageLower, start, end) };
}

/** Longest quote the persona asks for; longer ones are not a single clause. */
const MAX_QUOTE_CHARS = 300;

function collapseWhitespace(s: string): string {
  return s.replace(/\s+/g, " ").trim();
}

const isWordChar = (c: string | undefined) => c !== undefined && /[\p{L}\p{N}]/u.test(c);

/** A quote may not begin or end in the middle of a word. */
function onWordBoundary(text: string, start: number, end: number): boolean {
  if (isWordChar(text[start]) && isWordChar(text[start - 1])) return false;
  if (isWordChar(text[end - 1]) && isWordChar(text[end])) return false;
  return true;
}

/** Severity sort: critical → low */
const ORDER: Record<string, number> = {
  critical: 0,
  high: 1,
  medium: 2,
  low: 3,
};

export function rankFindings(findings: RiskFinding[]): RiskFinding[] {
  return [...findings].sort((a, b) => {
    const sev = (ORDER[a.severity] ?? 9) - (ORDER[b.severity] ?? 9);
    if (sev !== 0) return sev;
    // Traps before expected payment lines when severity ties.
    const aPay = a.risk_type === "payment_obligation" ? 1 : 0;
    const bPay = b.risk_type === "payment_obligation" ? 1 : 0;
    return aPay - bPay;
  });
}
