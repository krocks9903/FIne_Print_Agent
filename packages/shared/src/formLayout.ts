/**
 * Filled-in PDF forms usually print the typed-in values (rent, dates, names) as a separate block of
 * text at the end of the page, after the printed form. In content-stream order a clause then reads
 * "Your rent for the term is $ ." and the amount "12600.00" turns up dozens of lines later, so
 * nothing can quote the clause and its amount together.
 *
 * placeFormFieldText() moves each such value to where it is drawn: into the blank of the printed
 * line it sits on. Everything else keeps its original order. The server parser and the browser PDF
 * viewer both run it on pdf.js text items, so verified quotes still map back to on-page highlights.
 *
 * Pure and dependency-free (runs in Node and in the browser).
 */

export interface PositionedText {
  str: string;
  /** pdf.js text transform: [a, b, c, d, x, y]; x/y is the baseline origin in PDF units. */
  transform: number[];
  width: number;
  height: number;
  fontName?: string;
}

/** Longest text (non-space characters) treated as a typed-in value. */
const MAX_VALUE_CHARS = 60;
/**
 * A value printed just before a line's first word ("12 installments") must be this close, in font
 * heights. Kept below a typical column gutter (~2.5 heights) so text never jumps between columns.
 */
const LEAD_GAP_HEIGHTS = 2;

interface Fragment<T> {
  items: T[];
  /** Ink = items with visible text (not spaces, underscores or dot leaders). */
  ink: number[];
  x0: number;
  x1: number;
  y: number;
  h: number;
  used: boolean;
}

interface Piece<T> {
  frag: number;
  items: T[];
  x0: number;
  x1: number;
  chars: number;
  font?: string;
}

interface Placement<T> {
  host: number;
  /** Insert before this index of the host's items (items.length = at the end). */
  before: number;
  x0: number;
  items: T[];
}

const isBlankText = (s: string) => /^[\s_]*$/.test(s) || /^\s*\.{3,}\s*$/.test(s);
const xOf = (it: PositionedText) => it.transform[4] ?? 0;
const yOf = (it: PositionedText) => it.transform[5] ?? 0;
const nonSpace = (s: string) => s.replace(/\s/g, "").length;

/** Consecutive items on one baseline, left to right. */
function buildFragments<T extends PositionedText>(items: T[]): Fragment<T>[] {
  const frags: Fragment<T>[] = [];
  let cur: Fragment<T> | null = null;
  for (const it of items) {
    if (!it.str) {
      // Empty markers (end-of-line, marked content) carry no position worth trusting.
      if (cur) cur.items.push(it);
      else frags.push((cur = { items: [it], ink: [], x0: NaN, x1: NaN, y: NaN, h: 0, used: false }));
      continue;
    }
    const x = xOf(it);
    const y = yOf(it);
    const ink = !isBlankText(it.str);
    if (cur && !Number.isNaN(cur.x0)) {
      const h = Math.max(cur.h, ink ? it.height : 0, 4);
      const sameLine = Math.abs(y - cur.y) <= 0.5 * h;
      const forward = x >= cur.x1 - 0.5 * h;
      const near = x - cur.x1 <= 6 * h;
      if (sameLine && forward && near) {
        if (ink) {
          cur.ink.push(cur.items.length);
          cur.h = Math.max(cur.h, it.height);
        }
        cur.items.push(it);
        cur.x1 = Math.max(cur.x1, x + it.width);
        continue;
      }
    } else if (cur) {
      // A fragment of only empty markers adopts the first positioned item.
      cur.x0 = x;
      cur.x1 = x + it.width;
      cur.y = y;
      if (ink) {
        cur.ink.push(cur.items.length);
        cur.h = it.height;
      }
      cur.items.push(it);
      continue;
    }
    cur = {
      items: [it],
      ink: ink ? [0] : [],
      x0: x,
      x1: x + it.width,
      y,
      h: ink ? it.height : 0,
      used: false,
    };
    frags.push(cur);
  }
  return frags;
}

/** A fragment split at wide blanks: "12␣␣␣␣␣␣1050.00" is two values printed on one line. */
function piecesOf<T extends PositionedText>(frag: Fragment<T>, index: number): Piece<T>[] {
  const pieces: Piece<T>[] = [];
  let run: T[] = [];
  const flush = () => {
    const inked = run.filter((it) => !isBlankText(it.str));
    if (inked.length) {
      pieces.push({
        frag: index,
        items: run,
        x0: Math.min(...inked.map(xOf)),
        x1: Math.max(...inked.map((it) => xOf(it) + it.width)),
        chars: inked.reduce((n, it) => n + nonSpace(it.str), 0),
        font: inked[0]?.fontName,
      });
    }
    run = [];
  };
  const wide = Math.max(frag.h, 4) * 1.5;
  for (const it of frag.items) {
    if (it.str && isBlankText(it.str) && it.width > wide) {
      flush();
      continue;
    }
    run.push(it);
  }
  flush();
  return pieces;
}

function sameLine(a: { y: number; h: number }, b: { y: number; h: number }): boolean {
  return Math.abs(a.y - b.y) <= 0.5 * Math.max(a.h, b.h, 4);
}

/** Where `piece` goes inside `host`, or null when it does not sit in one of the host's blanks. */
function slotIn<T extends PositionedText>(
  piece: Piece<T>,
  pieceFrag: Fragment<T>,
  host: Fragment<T>,
  frags: Fragment<T>[]
): number | null {
  if (!host.ink.length || !sameLine(pieceFrag, host)) return null;
  const tol = 1;
  const inkSpans = host.ink.map((i) => {
    const it = host.items[i];
    return { x0: xOf(it), x1: xOf(it) + it.width, i };
  });
  // Never on top of printed words: only in the gaps between them.
  if (inkSpans.some((s) => piece.x0 < s.x1 - tol && piece.x1 > s.x0 + tol)) return null;
  const firstInk = inkSpans[0];
  const lastInk = inkSpans[inkSpans.length - 1];
  const before = () => {
    const k = host.items.findIndex((it) => !!it.str && xOf(it) > piece.x0);
    return k < 0 ? host.items.length : k;
  };
  // Between two printed words, or in a drawn blank after the last one.
  if (piece.x0 >= firstInk.x1 - tol) {
    if (piece.x0 < lastInk.x0) return before();
    return piece.x0 <= host.x1 + tol ? before() : null;
  }
  // Before the line's first word: inside a drawn leading blank, or just ahead of the first word when
  // the value is in another font and nothing else on the line sits to its left.
  if (piece.x1 <= firstInk.x0 + tol) {
    if (piece.x0 >= host.x0 - tol && host.x0 < firstInk.x0) return 0;
    const h = Math.max(host.h, pieceFrag.h, 4);
    const gap = firstInk.x0 - piece.x1;
    const font = host.items[firstInk.i]?.fontName;
    if (gap > LEAD_GAP_HEIGHTS * h || !piece.font || !font || piece.font === font) return null;
    const crowded = frags.some(
      (f) =>
        f !== host &&
        f.ink.length &&
        sameLine(f, pieceFrag) &&
        f.ink.some((i) => {
          const it = f.items[i];
          if (f === pieceFrag && piece.items.includes(it)) return false;
          const end = xOf(it) + it.width;
          return end <= piece.x0 + tol && piece.x0 - end <= LEAD_GAP_HEIGHTS * h;
        })
    );
    return crowded ? null : 0;
  }
  return null;
}

/**
 * Reorders pdf.js text items so typed-in form values follow the printed words they fill in.
 * Returns the same item objects; only their order changes. Pages without such values are unchanged.
 */
export function placeFormFieldText<T extends PositionedText>(items: T[]): T[] {
  if (items.length < 3) return items;
  const frags = buildFragments(items);
  if (frags.length < 2) return items;

  const placements: Placement<T>[] = [];
  const moved = new Set<T>();
  const donor = new Set<number>();
  for (let fi = 0; fi < frags.length; fi++) {
    const frag = frags[fi];
    if (!frag.ink.length || frag.used) continue;
    for (const piece of piecesOf(frag, fi)) {
      if (piece.chars > MAX_VALUE_CHARS) continue;
      let best: { host: number; before: number; dy: number } | null = null;
      // Values are drawn after the printed form, so a piece only ever moves back to an earlier line.
      // (Printed words that happen to sit between two typed-in values must never move.)
      for (let hi = 0; hi < fi; hi++) {
        const host = frags[hi];
        if (donor.has(hi) || !host.ink.length) continue;
        const before = slotIn(piece, frag, host, frags);
        if (before === null) continue;
        const dy = Math.abs(host.y - frag.y);
        if (!best || dy < best.dy) best = { host: hi, before, dy };
      }
      if (!best) continue;
      placements.push({ host: best.host, before: best.before, x0: piece.x0, items: piece.items });
      for (const it of piece.items) moved.add(it);
      frags[best.host].used = true;
      donor.add(fi);
    }
  }
  if (!placements.length) return items;

  const out: T[] = [];
  const emitInto = (hi: number) => {
    const host = frags[hi];
    const here = placements
      .filter((p) => p.host === hi)
      .sort((a, b) => a.before - b.before || a.x0 - b.x0);
    let p = 0;
    for (let k = 0; k <= host.items.length; k++) {
      while (p < here.length && here[p].before === k) out.push(...here[p++].items);
      const it = host.items[k];
      if (it && !moved.has(it)) out.push(it);
    }
  };
  for (let fi = 0; fi < frags.length; fi++) emitInto(fi);
  return out;
}
