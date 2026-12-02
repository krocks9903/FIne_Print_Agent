/**
 * PDF → page-mapped text. Used as an MCP tool AND imported directly by the orchestrator.
 * Owner lane: MCP / document pipeline (see docs/TEAM_OWNERSHIP.md).
 */

import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import type { DocumentPage, ParseResult } from "@fineprint/shared";

/**
 * PDFs often draw titles as spaced glyphs ("E a r l y T e r m").
 * Collapse letter-spacing but keep a space before a new Capital letter (new word).
 * Word boundaries keep ordinary prose intact: "end of a one-year" must not become "ofaone-year".
 */
export function collapseSpacedLetters(text: string): string {
  return text.replace(/\b(?:[A-Za-z] ){2,}[A-Za-z]\b/g, (run) => {
    const parts = run.split(" ");
    if (!parts.every((p) => p.length === 1)) return run;
    let out = parts[0] ?? "";
    for (let i = 1; i < parts.length; i++) {
      const ch = parts[i] ?? "";
      const prev = parts[i - 1] ?? "";
      if (/[A-Z]/.test(ch) && /[a-z]/.test(prev)) out += ` ${ch}`;
      else out += ch;
    }
    return out;
  });
}

export function normalizePageText(text: string): string {
  let t = collapseSpacedLetters(text.replace(/\s+/g, " ")).trim();
  // Repair common glue from "a" + letter-spaced word ("Lessoramonthly", "remitarecurring").
  t = t.replace(
    /\b(Lessor|Lessee|Tenant|Landlord|shall|pay|remit)a(monthly|recurring)\b/gi,
    "$1 a $2"
  );
  t = t.replace(/([a-z])a(monthly|recurring)\b/gi, "$1 a $2");
  return t.replace(/\s+/g, " ").trim();
}

/** The subset of a pdf.js text item that page assembly uses. */
export interface PositionedTextItem {
  str: string;
  fontName?: string;
  /** [a, b, c, d, x, y]: x/y is the baseline origin in PDF units. */
  transform?: number[];
  width?: number;
  height?: number;
}

/**
 * Joins a page's text items, putting filled-in form values back beside their labels.
 *
 * Leases filled in by e-sign/form tools draw the typed-in values (rent, deposit, dates, names)
 * as one block in a separate font at the END of the page's text stream. Joined in stream order,
 * "Your rent for the term is $" and its "11940.00" end up a page apart, so the model sees blank
 * "$" fields and every amount quote loses its number.
 *
 * Detection is deliberately narrow: the trailing run of items sharing one font, where that font
 * appears nowhere earlier on the page. Each such item is moved next to its nearest neighbour on
 * the same text line (after the closest item ending left of it, or before the closest item
 * starting right of it, whichever is nearer). Items with no neighbour on their line, and pages
 * without such a block, keep plain stream order.
 */
export function joinPageItems(items: PositionedTextItem[]): string {
  const plain = () => items.map((i) => i.str).join(" ");
  const live = items.filter((i) => i.str.trim());
  const hasPos = (i: PositionedTextItem) => Array.isArray(i.transform) && i.transform.length >= 6;
  if (live.length < 2 || !live.every(hasPos)) return plain();

  const tailFont = live[live.length - 1]!.fontName;
  if (!tailFont) return plain();
  let start = live.length;
  while (start > 0 && live[start - 1]!.fontName === tailFont) start--;
  if (start === 0) return plain();
  const main = live.slice(0, start);
  if (main.some((i) => i.fontName === tailFont)) return plain();
  const fills = live.slice(start);

  const x = (i: PositionedTextItem) => i.transform![4]!;
  const y = (i: PositionedTextItem) => i.transform![5]!;
  const end = (i: PositionedTextItem) => x(i) + (i.width ?? 0);

  const after = new Map<number, PositionedTextItem[]>();
  const before = new Map<number, PositionedTextItem[]>();
  const unplaced: PositionedTextItem[] = [];
  for (const f of fills) {
    const tol = Math.max(2, (f.height || 10) * 0.5);
    let left = -1;
    let leftGap = Infinity;
    let right = -1;
    let rightGap = Infinity;
    main.forEach((m, idx) => {
      if (Math.abs(y(m) - y(f)) > tol) return;
      const gl = x(f) - end(m);
      if (gl >= -1 && gl < leftGap) {
        leftGap = gl;
        left = idx;
      }
      const gr = x(m) - end(f);
      if (gr >= -1 && gr < rightGap) {
        rightGap = gr;
        right = idx;
      }
    });
    if (left < 0 && right < 0) unplaced.push(f);
    else if (left >= 0 && leftGap <= rightGap) after.set(left, [...(after.get(left) ?? []), f]);
    else before.set(right, [...(before.get(right) ?? []), f]);
  }

  const byX = (a: PositionedTextItem, b: PositionedTextItem) => x(a) - x(b);
  const out: string[] = [];
  main.forEach((m, idx) => {
    for (const f of (before.get(idx) ?? []).sort(byX)) out.push(f.str);
    out.push(m.str);
    for (const f of (after.get(idx) ?? []).sort(byX)) out.push(f.str);
  });
  for (const f of unplaced) out.push(f.str);
  return out.join(" ");
}

/**
 * Parse a PDF buffer into per-page text suitable for citation checks.
 *
 * Uses pdfjs-dist directly instead of the `pdf-parse` package: pdf-parse
 * bundles a years-old, frozen pdf.js build that throws "bad XRef entry" /
 * "Command token too long" on some perfectly valid, standards-compliant PDFs
 * (verified against byte-accurate xref tables from multiple generators) —
 * a real risk for user-uploaded leases, not just synthetic test fixtures.
 */
export async function parsePdfBuffer(buffer: Buffer): Promise<ParseResult> {
  if (!buffer?.length) {
    return {
      pages: [],
      meta: { pageCount: 0, charCount: 0, empty: true },
    };
  }

  // pdf.js misreads Node Buffers (reads the wrong backing bytes); hand it a plain, standalone Uint8Array.
  const bytes = new Uint8Array(buffer.byteLength);
  bytes.set(buffer);
  const loadingTask = getDocument({
    data: bytes,
    useSystemFonts: true,
  });

  try {
    const doc = await loadingTask.promise;
    const pages: DocumentPage[] = [];
    for (let i = 1; i <= doc.numPages; i++) {
      const page = await doc.getPage(i);
      const content = await page.getTextContent();
      const text = normalizePageText(
        joinPageItems(
          content.items.flatMap((item): PositionedTextItem[] => ("str" in item ? [item] : []))
        )
      );
      pages.push({ page: i, text });
    }

    const charCount = pages.reduce((n, p) => n + p.text.length, 0);
    return {
      pages,
      meta: {
        pageCount: pages.length,
        charCount,
        empty: charCount === 0,
      },
    };
  } finally {
    await loadingTask.destroy();
  }
}

export function pagesToAgentContext(pages: DocumentPage[], maxChars = 24_000): string {
  const parts: string[] = [];
  let used = 0;
  for (const p of pages) {
    const block = `--- PAGE ${p.page} ---\n${p.text}\n`;
    if (used + block.length > maxChars) break;
    parts.push(block);
    used += block.length;
  }
  return parts.join("\n");
}
