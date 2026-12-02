/**
 * Pure helper: find a verified quote inside the text items pdf.js reports for a rendered page,
 * so the viewer can draw a highlight over the exact words.
 *
 * The server's page text joins pdf.js items with spaces and then normalizes spacing (letter-spaced
 * headings collapse, runs of whitespace shrink). To match regardless of those differences both
 * sides are reduced to a "skeleton": lower case, typography folded, whitespace and symbol glyphs
 * removed. Every skeleton character remembers which item and character it came from, so a match
 * maps back to character ranges inside individual items.
 *
 * When a quote cannot be located, callers get null and must say so. Coordinates are never guessed.
 */

import { findSensitiveSpans, type RedactionKind } from "@fineprint/shared";

export interface TextItemLike {
  str: string;
  /** pdf.js text-item transform; when present, glued matching only joins items on the same line that sit close together. */
  transform?: number[];
  /** pdf.js text-item width in PDF units (same space as transform). */
  width?: number;
}

export interface ItemRange {
  /** Index into the items array. */
  item: number;
  /** Character range inside items[item].str, end exclusive. */
  start: number;
  end: number;
}

export interface Skeleton {
  text: string;
  /** For each skeleton character: [item index, character offset in item.str]. */
  map: Array<[number, number]>;
}

/** Same symbol ranges the server's cleanText() strips (arrows, dingbats, private-use, U+FFFD). */
const SYMBOL_RE = /[←-⇿─-➿⤀-⥿⬀-⯿-�]/;

function foldChar(c: string): string {
  if (/[‐-―−﹘﹣－]/.test(c)) return "-";
  if (/[‘’‚‛′＇]/.test(c)) return "'";
  if (/[“-‟″＂]/.test(c)) return '"';
  return c.toLowerCase();
}

function keep(c: string): boolean {
  return !/\s/.test(c) && !SYMBOL_RE.test(c);
}

export function buildSkeleton(items: TextItemLike[]): Skeleton {
  let text = "";
  const map: Array<[number, number]> = [];
  items.forEach((it, i) => {
    const s = it.str ?? "";
    for (let k = 0; k < s.length; k++) {
      const c = s[k];
      if (!keep(c)) continue;
      const f = foldChar(c);
      text += f;
      for (let j = 0; j < f.length; j++) map.push([i, k]);
    }
  });
  return { text, map };
}

export function skeletonOf(s: string): string {
  let out = "";
  for (const c of s) if (keep(c)) out += foldChar(c);
  return out;
}

function toRanges(sk: Skeleton, from: number, to: number): ItemRange[] {
  const ranges: ItemRange[] = [];
  for (let i = from; i < to; i++) {
    const [item, off] = sk.map[i];
    const last = ranges[ranges.length - 1];
    if (last && last.item === item) {
      last.start = Math.min(last.start, off);
      last.end = Math.max(last.end, off + 1);
    } else {
      ranges.push({ item, start: off, end: off + 1 });
    }
  }
  return ranges;
}

/** Item ranges covering the first occurrence of `quote`, or null when it is not on the page. */
export function locateQuote(sk: Skeleton, quote: string): ItemRange[] | null {
  const q = skeletonOf(quote);
  if (q.length < 4) return null;
  let at = sk.text.indexOf(q);
  if (at < 0) {
    // The citation check accepts a quote whose final punctuation the PDF lacks; do the same here.
    const trimmed = q.replace(/[.,;:]+$/, "");
    if (trimmed.length >= 4) at = sk.text.indexOf(trimmed);
    if (at < 0) return null;
    return toRanges(sk, at, at + trimmed.length);
  }
  return toRanges(sk, at, at + q.length);
}

/** Every occurrence of `query` on the page (document search). */
export function locateAll(sk: Skeleton, query: string, limit = 200): ItemRange[][] {
  const q = skeletonOf(query);
  if (q.length < 2) return [];
  const out: ItemRange[][] = [];
  let from = 0;
  while (out.length < limit) {
    const at = sk.text.indexOf(q, from);
    if (at < 0) break;
    out.push(toRanges(sk, at, at + q.length));
    from = at + q.length;
  }
  return out;
}

export interface SensitiveMark {
  kind: RedactionKind;
  ranges: ItemRange[];
}

type CharMap = Array<[number, number] | null>;

function marksFromText(text: string, map: CharMap): SensitiveMark[] {
  const marks: SensitiveMark[] = [];
  for (const span of findSensitiveSpans(text)) {
    const ranges: ItemRange[] = [];
    for (let c = span.start; c < span.end; c++) {
      const at = map[c];
      if (!at) continue;
      const [item, off] = at;
      const last = ranges[ranges.length - 1];
      if (last && last.item === item) {
        last.start = Math.min(last.start, off);
        last.end = Math.max(last.end, off + 1);
      } else {
        ranges.push({ item, start: off, end: off + 1 });
      }
    }
    if (ranges.length) marks.push({ kind: span.kind, ranges });
  }
  return marks;
}

function markKey(m: SensitiveMark): string {
  return `${m.kind}:${m.ranges.map((r) => `${r.item}:${r.start}-${r.end}`).join(",")}`;
}

/** True when b should be concatenated onto a (no inserted space) for phone/email/SSN reassembly. */
function itemsTouch(a: TextItemLike | undefined, b: TextItemLike): boolean {
  if (!a) return false;
  if (!a.transform || !b.transform || a.width == null) {
    // No geometry (unit tests): glue everything; the space-joined pass still runs too.
    return true;
  }
  const font = Math.hypot(a.transform[0], a.transform[1]) || 10;
  const sameLine = Math.abs(a.transform[5] - b.transform[5]) < font * 0.35;
  const gap = b.transform[4] - (a.transform[4] + a.width);
  // Split digits/`(555)` fragments sit almost flush; a real word gap is ~0.2–0.4em+.
  return sameLine && gap < font * 0.2;
}

/**
 * Values the server redacts (phone numbers, SSNs, emails, card and account numbers, …), located in a
 * page's text items so the viewer can cover them.
 *
 * pdf.js often splits a phone or SSN across items (`(`, `239`, `)`, `555-0199`). A pure
 * space-join turns that into `( 239 ) 555-0199` and the regexes miss it. A pure concatenate can
 * glue the previous line onto an email and over-match. We run a space-join pass and a geometry-aware
 * glue pass (same line + small gap only), then union the hits.
 */
export function locateSensitive(items: TextItemLike[]): SensitiveMark[] {
  const joinedMap: CharMap = [];
  const gluedMap: CharMap = [];
  const joinedText = { v: "" };
  const gluedText = { v: "" };

  const pushSpace = (text: { v: string }, map: CharMap) => {
    if (text.v && !text.v.endsWith(" ")) {
      text.v += " ";
      map.push(null);
    }
  };

  items.forEach((it, i) => {
    const s = it.str ?? "";
    const prev = i > 0 ? items[i - 1] : undefined;
    pushSpace(joinedText, joinedMap);
    if (!itemsTouch(prev, it)) pushSpace(gluedText, gluedMap);
    for (let k = 0; k < s.length; k++) {
      const ch = s[k];
      if (/\s/.test(ch)) {
        pushSpace(joinedText, joinedMap);
        pushSpace(gluedText, gluedMap);
        continue;
      }
      joinedText.v += ch;
      joinedMap.push([i, k]);
      gluedText.v += ch;
      gluedMap.push([i, k]);
    }
  });

  const byKey = new Map<string, SensitiveMark>();
  for (const m of [
    ...marksFromText(joinedText.v, joinedMap),
    ...marksFromText(gluedText.v, gluedMap),
  ]) {
    byKey.set(markKey(m), m);
  }
  return [...byKey.values()];
}

export interface Rect {
  left: number;
  top: number;
  width: number;
  height: number;
}

/**
 * Screen rectangle for part of a text item. `tx` is the item's transform already multiplied by
 * the viewport transform (pdf.js Util.transform(viewport.transform, item.transform)); `width` is
 * the item width in viewport units. Partial items are sized by character share, which is close
 * for proportional fonts and exact for whole items. Horizontal text only.
 */
export function rectFor(tx: number[], width: number, strLength: number, start: number, end: number): Rect {
  const fontHeight = Math.hypot(tx[2], tx[3]) || Math.hypot(tx[0], tx[1]);
  const len = Math.max(1, strLength);
  const x = tx[4] + (width * start) / len;
  const w = (width * (end - start)) / len;
  return { left: x, top: tx[5] - fontHeight * 0.86, width: Math.max(1, w), height: fontHeight * 1.12 };
}
