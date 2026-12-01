/**
 * Draws a ReportModel as a PDF with pdfkit (MIT, already part of the stack). Server only.
 *
 * Layout: US Letter, 48pt margins, warm off-white pages, navy ink, DejaVu Serif for headings and
 * figures, Lato for text. Each section opens a new page; content is cut into units that are never
 * split (a table row, a timeline entry, a quotation), headings stay with what follows them, and
 * table headers repeat after a page break. Headers are drawn per page; footers and "NN / TT" page
 * numbers are drawn once the page count is known. All text is real, selectable PDF text.
 */
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import PDFDocument from "pdfkit";
import type { Block, ReportModel, ReportSection, Tone } from "./model";

export interface ReportFonts {
  serif: Buffer;
  sans: Buffer;
  sansBold: Buffer;
  sansItalic: Buffer;
  /** DejaVu Sans: draws symbols the other fonts lack (✓, ☐, arrows) so quotations stay exact. */
  symbols: Buffer;
}

/** Reads the bundled fonts (apps/web/assets/fonts) from the app directory or the repository root. */
export function loadReportFonts(dir?: string): ReportFonts {
  const candidates = dir ? [dir] : [path.join(process.cwd(), "assets", "fonts"), path.join(process.cwd(), "apps", "web", "assets", "fonts")];
  const found = candidates.find((d) => existsSync(path.join(d, "Lato-Regular.ttf")));
  if (!found) throw new Error(`Report fonts not found (looked in ${candidates.join(", ")})`);
  const read = (f: string) => readFileSync(path.join(found, f));
  return {
    serif: read("DejaVuSerif.ttf"),
    sans: read("Lato-Regular.ttf"),
    sansBold: read("Lato-Bold.ttf"),
    sansItalic: read("Lato-Italic.ttf"),
    symbols: read("DejaVuSans.ttf"),
  };
}

const W = 612;
const H = 792;
const M = 48;
const CW = W - 2 * M;
const SECTION_TOP = 82;
const BOTTOM = 734;

const C = {
  bg: "#F8F6F1",
  ink: "#1B2638",
  navy: "#1B2B45",
  muted: "#5E6673",
  faint: "#878D97",
  green: "#3D6B5F",
  rule: "#DCD8CF",
  band: "#E6ECE8",
  white: "#FFFFFF",
  heroLabel: "#C9D3DF",
  heroNote: "#D3DAE3",
};
const TONE: Record<Tone, string> = { critical: "#8E2F27", high: "#A3473C", medium: "#946C24", low: "#5E6673", review: "#946C24" };

type FontName = "serif" | "sans" | "sansBold" | "sansItalic" | "symbols";

interface TextOpts {
  width?: number;
  align?: "left" | "right" | "center";
  lineGap?: number;
  cs?: number;
}

/** A piece of content that is never split across pages. */
interface Unit {
  height: number;
  draw: (y: number) => void;
  /** Move to the next page together with the following unit. */
  keepWithNext?: boolean;
  /** Drawn again at the top of a new page before this unit (a table header). */
  header?: Unit;
}

type Doc = InstanceType<typeof PDFDocument>;

class Renderer {
  private readonly doc: Doc;
  private y = 0;
  private sectionNo = "";
  private section: ReportSection | null = null;
  /** Characters each font cannot draw, so text falls back to DejaVu Serif instead of empty boxes. */
  private readonly missing = new Map<FontName, (cp: number) => boolean>();

  constructor(private readonly model: ReportModel, fonts: ReportFonts) {
    this.doc = new PDFDocument({
      size: "LETTER",
      margins: { top: 0, bottom: 0, left: 0, right: 0 },
      autoFirstPage: false,
      bufferPages: true,
      lang: "en-US",
      displayTitle: true,
      info: { Title: model.info.title, Subject: model.info.subject, Author: "FinePrint", Creator: "FinePrint", CreationDate: model.info.created },
    });
    this.doc.registerFont("serif", fonts.serif);
    this.doc.registerFont("sans", fonts.sans);
    this.doc.registerFont("sansBold", fonts.sansBold);
    this.doc.registerFont("sansItalic", fonts.sansItalic);
    this.doc.registerFont("symbols", fonts.symbols);
    for (const f of ["serif", "sans", "sansBold", "sansItalic", "symbols"] as FontName[]) {
      this.doc.font(f);
      // pdfkit's embedded font wraps a fontkit font; used only to test glyph coverage.
      const fk = (this.doc as unknown as { _font: { font: { hasGlyphForCodePoint(cp: number): boolean } } })._font.font;
      this.missing.set(f, (cp) => !fk.hasGlyphForCodePoint(cp));
    }
  }

  // ---------------------------------------------------------------- text primitives

  /**
   * The first font that can draw every character of the text: the intended one, then DejaVu Serif,
   * then DejaVu Sans. Only a character none of them has is shown as "?".
   */
  private prep(text: string, font: FontName): { text: string; font: FontName } {
    // U+2010/U+2011 (hyphen, non-breaking hyphen) look exactly like "-", which every font has.
    const clean = text.replace(/\s+/g, " ").replace(/[‐‑]/g, "-").trim();
    const chars = [...clean].map((ch) => ch.codePointAt(0)!);
    for (const f of [font, "serif", "symbols"] as FontName[]) {
      const lacks = this.missing.get(f)!;
      if (!chars.some(lacks)) return { text: clean, font: f };
    }
    const lacks = this.missing.get("symbols")!;
    return { text: [...clean].map((ch) => (lacks(ch.codePointAt(0)!) ? "?" : ch)).join(""), font: "symbols" };
  }

  private measure(text: string, font: FontName, size: number, o: TextOpts = {}): number {
    if (!text) return 0;
    const p = this.prep(text, font);
    this.doc.font(p.font).fontSize(size);
    return this.doc.heightOfString(p.text, { width: o.width ?? CW, lineGap: o.lineGap ?? 0, characterSpacing: o.cs ?? 0 });
  }

  private widthOf(text: string, font: FontName, size: number, cs = 0): number {
    const p = this.prep(text, font);
    this.doc.font(p.font).fontSize(size);
    return this.doc.widthOfString(p.text, { characterSpacing: cs });
  }

  private text(text: string, x: number, y: number, font: FontName, size: number, color: string, o: TextOpts = {}): void {
    if (!text) return;
    const p = this.prep(text, font);
    this.doc
      .font(p.font)
      .fontSize(size)
      .fillColor(color)
      .text(p.text, x, y, { width: o.width ?? CW, align: o.align ?? "left", lineGap: o.lineGap ?? 0, characterSpacing: o.cs ?? 0, lineBreak: true });
  }

  private rule(y: number, x1 = M, x2 = M + CW, color = C.rule, width = 0.6): void {
    this.doc.moveTo(x1, y).lineTo(x2, y).lineWidth(width).strokeColor(color).stroke();
  }

  // ---------------------------------------------------------------- pages

  private newPage(): void {
    this.doc.addPage();
    this.doc.rect(0, 0, W, H).fill(C.bg);
    this.text("FinePrint", M, 30, "serif", 20, C.ink, { width: 200 });
    this.text(this.model.headerLabel, M + 180, 37, "sansBold", 9, C.muted, { width: CW - 180, align: "right", cs: 0.6 });
    this.rule(62);
  }

  /** Every section opens on a new page, like the reference. */
  private startSection(section: ReportSection, no: number): void {
    this.section = section;
    this.sectionNo = String(no).padStart(2, "0");
    this.newPage();
    let y = SECTION_TOP;
    this.text(`${this.sectionNo}  /  ${section.eyebrow}`, M, y, "sansBold", 9, C.green, { cs: 0.6 });
    y += 16;
    this.text(section.title, M, y, "serif", 29, C.ink, { lineGap: -2 });
    y += this.measure(section.title, "serif", 29, { lineGap: -2 }) + 6;
    this.text(section.intro, M, y, "sans", 11, C.muted, { lineGap: 2 });
    y += this.measure(section.intro, "sans", 11, { lineGap: 2 }) + 22;
    this.rule(y);
    this.y = y + 20;
  }

  private continuePage(): void {
    this.newPage();
    this.text(`${this.sectionNo}  /  ${this.section!.eyebrow}  (CONTINUED)`, M, SECTION_TOP, "sansBold", 9, C.green, { cs: 0.6 });
    this.y = SECTION_TOP + 26;
  }

  private place(units: Unit[]): void {
    const top = SECTION_TOP + 26;
    units.forEach((u, i) => {
      const next = units[i + 1];
      const need = u.height + (u.keepWithNext && next ? next.height : 0);
      if (this.y + need > BOTTOM && this.y > top + 1) {
        this.continuePage();
        // A table row that moves to a new page brings the table's header with it.
        if (u.header) {
          u.header.draw(this.y);
          this.y += u.header.height;
        }
      }
      u.draw(this.y);
      this.y += u.height;
    });
  }

  private footers(): void {
    const range = this.doc.bufferedPageRange();
    const total = String(range.count).padStart(2, "0");
    for (let i = range.start; i < range.start + range.count; i++) {
      this.doc.switchToPage(i);
      this.rule(748);
      this.text(this.model.footer, M, 757, "sans", 9, C.muted, { width: 360 });
      this.text(`${String(i + 1).padStart(2, "0")} / ${total}`, M + CW - 120, 757, "sansBold", 9, C.ink, { width: 120, align: "right" });
    }
  }

  // ---------------------------------------------------------------- blocks

  private units(b: Block): Unit[] {
    switch (b.kind) {
      case "heading": {
        return [{ height: 24, keepWithNext: true, draw: (y) => this.text(b.text, M, y + 6, "sansBold", 9, C.green, { cs: 0.6 }) }];
      }
      case "text": {
        const size = b.small ? 9.5 : 10.5;
        const color = b.small ? C.muted : C.ink;
        return this.paragraphs(b.text, "sans", size, CW, 3).map((t, i, all) => ({
          height: this.measure(t, "sans", size, { lineGap: 3 }) + (i === all.length - 1 ? 12 : 2),
          draw: (y) => this.text(t, M, y, "sans", size, color, { lineGap: 3 }),
        }));
      }
      case "hero": {
        const pad = 22;
        const sideW = b.side ? 170 : 0;
        const noteW = CW - 2 * pad;
        const noteH = this.measure(b.note, "sans", 10, { width: noteW, lineGap: 2 });
        const h = pad + 74 + noteH + 20;
        return [
          {
            height: h + 20,
            draw: (y) => {
              this.doc.rect(M, y, CW, h).fill(C.navy);
              this.text(b.label, M + pad, y + pad, "sansBold", 9, C.heroLabel, { width: CW - 2 * pad - sideW, cs: 0.5 });
              this.text(b.value, M + pad, y + pad + 14, "serif", 38, C.white, { width: CW - 2 * pad - sideW });
              this.text(b.note, M + pad, y + pad + 70, "sans", 10, C.heroNote, { width: noteW, lineGap: 2 });
              if (b.side) {
                this.text(b.side.value, M + CW - pad - sideW, y + pad + 16, "sansBold", 16, C.white, { width: sideW, align: "right" });
                this.text(b.side.label, M + CW - pad - sideW, y + pad + 38, "sans", 10, C.heroLabel, { width: sideW, align: "right" });
              }
            },
          },
        ];
      }
      case "stats": {
        const colW = CW / 3;
        const inner = colW - 18;
        const heights = b.items.map((s) => 28 + 6 + this.measure(s.label, "sansBold", 10, { width: inner }) + 4 + this.measure(s.note, "sans", 9, { width: inner }));
        const h = Math.max(...heights) + 6;
        return [
          {
            height: h + 22,
            draw: (y) => {
              b.items.forEach((s, i) => {
                const x = M + i * colW + (i ? 12 : 2);
                this.text(s.value, x, y, "serif", 23, C.ink, { width: inner });
                const ly = y + 34;
                this.text(s.label, x, ly, "sansBold", 10, C.ink, { width: inner });
                this.text(s.note, x, ly + this.measure(s.label, "sansBold", 10, { width: inner }) + 4, "sans", 9, C.muted, { width: inner });
                if (i) this.doc.moveTo(M + i * colW, y - 4).lineTo(M + i * colW, y + h).lineWidth(0.6).strokeColor(C.rule).stroke();
              });
              this.rule(y + h + 12);
            },
          },
        ];
      }
      case "priorities": {
        const tagW = 75;
        const citeW = 90;
        const textW = CW - tagW - 10;
        const titleW = CW - tagW - citeW - 10;
        return b.items.map((p) => {
          const th = this.measure(p.title, "sansBold", 12, { width: titleW });
          const xh = this.measure(p.text, "sans", 10, { width: textW, lineGap: 2 });
          const h = th + 6 + xh + 18;
          return {
            height: h,
            draw: (y) => {
              this.text(p.tag, M, y + 2, "sansBold", 9, TONE[p.tone], { width: tagW - 6, cs: 0.4 });
              this.text(p.title, M + tagW, y, "sansBold", 12, C.ink, { width: titleW });
              this.text(p.cite, M + CW - citeW, y + 1, "sans", 9, C.green, { width: citeW, align: "right" });
              this.text(p.text, M + tagW, y + th + 6, "sans", 10, C.ink, { width: textW, lineGap: 2 });
              this.rule(y + h - 10);
            },
          };
        });
      }
      case "table": {
        const inner = CW - 10;
        const xs: number[] = [];
        let acc = M + 5;
        for (const c of b.columns) {
          xs.push(acc);
          acc += c.width * inner;
        }
        const colW = (i: number) => b.columns[i].width * inner - 8;
        const header: Unit = {
          height: 28,
          draw: (y) => {
            b.columns.forEach((c, i) => this.text(c.label, xs[i], y + 4, "sansBold", 10, C.muted, { width: colW(i), align: c.align }));
            this.rule(y + 22);
          },
        };
        const rows: Unit[] = b.rows.map((r) => {
          const h = Math.max(...r.map((cell, i) => this.measure(cell, "sans", 10, { width: colW(i), lineGap: 2 }))) + 18;
          return {
            height: h,
            header,
            draw: (y) => {
              r.forEach((cell, i) => this.text(cell, xs[i], y + 7, "sans", 10, C.ink, { width: colW(i), align: b.columns[i].align, lineGap: 2 }));
              this.rule(y + h - 2);
            },
          };
        });
        return [{ ...header, keepWithNext: true }, ...rows, { height: 14, draw: () => undefined }];
      }
      case "total": {
        const leftW = CW - 220;
        const wh = this.measure(b.work, "sansBold", 11, { width: leftW });
        const h = Math.max(54, 14 + wh + 4 + 12 + 14);
        return [
          {
            height: h + 22,
            draw: (y) => {
              this.doc.rect(M, y, CW, h).fill(C.band);
              this.text(b.work, M + 16, y + 14, "sansBold", 11, C.green, { width: leftW });
              this.text(b.caption, M + 16, y + 14 + wh + 4, "sans", 9, C.muted, { width: leftW });
              this.text(b.value, M + CW - 216, y + (h - 28) / 2, "serif", 24, C.green, { width: 200, align: "right" });
            },
          },
        ];
      }
      case "lines": {
        return b.items.map((l) => {
          const vw = Math.min(170, Math.max(60, this.widthOf(l.value, "sansBold", 11) + 4));
          const lw = CW - vw - 16;
          const lh = this.measure(l.label, "sansBold", 11, { width: lw });
          const nh = this.measure(l.note, "sans", 10, { width: CW - 20, lineGap: 2 });
          const h = lh + 4 + nh + 16;
          return {
            height: h,
            draw: (y) => {
              this.text(l.label, M, y, "sansBold", 11, C.ink, { width: lw });
              this.text(l.value, M + CW - vw, y, "sansBold", 11, C.ink, { width: vw, align: "right" });
              this.text(l.note, M, y + lh + 5, "sans", 10, C.muted, { width: CW - 20, lineGap: 2 });
              this.rule(y + h - 9);
            },
          };
        });
      }
      case "timeline": {
        const whenW = 128;
        const citeW = 95;
        const titleW = CW - whenW - citeW - 8;
        const textW = CW - whenW - 8;
        return b.items.map((t) => {
          const th = this.measure(t.title, "sansBold", 12, { width: titleW });
          const xh = this.measure(t.text, "sans", 10, { width: textW, lineGap: 2 });
          const wh = this.measure(t.when, "sansBold", 12, { width: whenW - 10 });
          const h = Math.max(th + 5 + xh, wh) + 17;
          return {
            height: h,
            draw: (y) => {
              this.text(t.when, M, y, "sansBold", 12, C.green, { width: whenW - 10 });
              this.text(t.title, M + whenW, y, "sansBold", 12, C.ink, { width: titleW });
              this.text(t.cite, M + CW - citeW, y + 1, "sans", 9, C.faint, { width: citeW, align: "right" });
              this.text(t.text, M + whenW, y + th + 5, "sans", 10, C.ink, { width: textW, lineGap: 2 });
              this.rule(y + h - 10);
            },
          };
        });
      }
      case "columns": {
        const gap = 16;
        const colW = b.cols.length > 1 ? (CW - gap) / 2 : CW;
        const inner = colW - 32;
        const itemH = (it: { text: string; cite: string }, width: number) => this.measureCited(it, width) + 8;
        const colH = (col: (typeof b.cols)[number]) => 16 + 20 + col.items.reduce((s, it) => s + itemH(it, inner), 0) + 8;
        const h = Math.max(...b.cols.map(colH));
        if (h <= 380) {
          return [
            {
              height: h + 18,
              draw: (y) =>
                b.cols.forEach((col, i) => {
                  const x = M + i * (colW + gap);
                  this.doc.rect(x, y, colW, h).fill(C.white);
                  this.doc.rect(x, y, colW, h).lineWidth(0.6).strokeColor(C.rule).stroke();
                  this.text(col.title, x + 16, y + 16, "sansBold", 12, C.ink, { width: inner });
                  let iy = y + 16 + 20;
                  for (const it of col.items) {
                    this.cited(it, x + 16, iy, inner);
                    iy += itemH(it, inner);
                  }
                }),
            },
          ];
        }
        // Too tall for side by side: one column after the other, an item at a time.
        const w = CW - 12;
        return b.cols.flatMap((col) => [
          { height: 26, keepWithNext: true, draw: (y: number) => this.text(col.title, M, y + 4, "sansBold", 12, C.ink) },
          ...col.items.map((it) => ({
            height: itemH(it, w) + 4,
            draw: (y: number) => {
              this.doc.rect(M, y, 2, itemH(it, w) - 8).fill(C.rule);
              this.cited(it, M + 12, y, w);
            },
          })),
        ]);
      }
      case "scenarios": {
        const valueW = 150;
        const textW = CW - valueW - 16;
        return b.items.map((s) => {
          const th = this.measure(s.title, "sansBold", 12, { width: textW });
          const xh = this.measure(s.text, "sans", 10, { width: textW, lineGap: 2 });
          const h = Math.max(th + 6 + xh, 30) + 20;
          return {
            height: h,
            draw: (y) => {
              this.text(s.title, M, y, "sansBold", 12, C.ink, { width: textW });
              this.text(s.value, M + CW - valueW, y - 2, "serif", 21, C.ink, { width: valueW, align: "right" });
              this.text(s.text, M, y + th + 6, "sans", 10, C.muted, { width: textW, lineGap: 2 });
              this.rule(y + h - 12);
            },
          };
        });
      }
      case "numbered": {
        const numW = 36;
        const citeW = 95;
        return b.items.map((it, i) => {
          const tw = CW - numW - (it.cite ? citeW + 8 : 0);
          const h = this.measure(it.text, "sans", 11, { width: tw, lineGap: 2 }) + 16;
          return {
            height: h,
            draw: (y) => {
              this.text(String(i + 1).padStart(2, "0"), M, y + 1, "sansBold", 11, C.green, { width: numW });
              this.text(it.text, M + numW, y, "sans", 11, C.ink, { width: tw, lineGap: 2 });
              if (it.cite) this.text(it.cite, M + CW - citeW, y + 2, "sans", 9, C.faint, { width: citeW, align: "right" });
              this.rule(y + h - 10);
            },
          };
        });
      }
      case "quoteList": {
        const citeW = 95;
        const tw = CW - 14 - citeW - 8;
        return b.items.flatMap((it) =>
          this.paragraphs(`“${it.text}”`, "sans", 10.5, tw, 2).map((part, k) => {
            const qh = this.measure(part, "sans", 10.5, { width: tw, lineGap: 2 });
            return {
              height: qh + 12,
              draw: (y: number) => {
                this.doc.rect(M, y, 2.5, qh).fill(C.green);
                this.text(part, M + 14, y, "sans", 10.5, C.ink, { width: tw, lineGap: 2 });
                if (k === 0) this.text(it.cite, M + CW - citeW, y + 1, "sans", 9, C.faint, { width: citeW, align: "right" });
              },
            };
          })
        );
      }
      case "evidence": {
        const qw = CW - 16;
        return b.items.flatMap((e) => {
          const parts = this.paragraphs(`“${e.quote}”`, "sans", 10.5, qw, 2);
          return parts.map((part, k) => {
            const first = k === 0;
            const last = k === parts.length - 1;
            const qh = this.measure(part, "sans", 10.5, { width: qw, lineGap: 2 });
            const nh = last && e.note ? this.measure(e.note, "sansItalic", 9.5, { width: qw, lineGap: 2 }) + 6 : 0;
            const head = first ? 21 : 0;
            const h = head + qh + nh + (last ? 17 : 6);
            return {
              height: h,
              draw: (y: number) => {
                if (first) {
                  this.text(e.title, M, y, "sansBold", 12, C.ink, { width: CW - 200 });
                  this.text(e.cite, M + CW - 190, y + 1, "sansBold", 10, C.green, { width: 190, align: "right" });
                }
                const qy = y + head;
                this.doc.rect(M, qy - 2, 2.5, qh + 4).fill(C.green);
                this.text(part, M + 14, qy, "sans", 10.5, C.muted, { width: qw, lineGap: 2 });
                if (nh) this.text(e.note, M + 14, qy + qh + 6, "sansItalic", 9.5, C.faint, { width: qw, lineGap: 2 });
                if (last) this.rule(y + h - 12);
              },
            };
          });
        });
      }
    }
  }

  /** A sentence followed on the same line by its citation in small muted type. */
  private measureCited(it: { text: string; cite: string }, width: number): number {
    return this.measure(`${it.text}   ${it.cite}`, "sans", 10, { width, lineGap: 2 });
  }

  private cited(it: { text: string; cite: string }, x: number, y: number, width: number): void {
    const p = this.prep(it.text, "sans");
    this.doc.font(p.font).fontSize(10).fillColor(C.ink).text(`${p.text}   `, x, y, { width, lineGap: 2, continued: true });
    this.doc.font("sans").fontSize(9).fillColor(C.muted).text(it.cite, { lineGap: 2, continued: false });
  }

  /**
   * Splits text that would not fit on one page into parts at sentence (or, failing that, word)
   * boundaries. Nothing is dropped; long quotations simply continue on the next page.
   */
  private paragraphs(text: string, font: FontName, size: number, width: number, lineGap: number): string[] {
    const limit = BOTTOM - (SECTION_TOP + 26) - 120;
    if (this.measure(text, font, size, { width, lineGap }) <= limit) return [text];
    const pieces = text.split(/(?<=[.;:])\s+/);
    const out: string[] = [];
    let cur = "";
    for (const piece of pieces.flatMap((p) => (this.measure(p, font, size, { width, lineGap }) > limit ? p.split(/\s+/) : [p]))) {
      const next = cur ? `${cur} ${piece}` : piece;
      if (cur && this.measure(next, font, size, { width, lineGap }) > limit) {
        out.push(cur);
        cur = piece;
      } else cur = next;
    }
    if (cur) out.push(cur);
    return out;
  }

  render(): Promise<Buffer> {
    const chunks: Buffer[] = [];
    const done = new Promise<Buffer>((resolve, reject) => {
      this.doc.on("data", (c: Buffer) => chunks.push(c));
      this.doc.on("end", () => resolve(Buffer.concat(chunks)));
      this.doc.on("error", reject);
    });
    this.model.sections.forEach((s, i) => {
      this.startSection(s, i + 1);
      this.place(s.blocks.flatMap((b) => this.units(b)));
    });
    this.footers();
    this.doc.end();
    return done;
  }
}

export function renderReport(model: ReportModel, fonts: ReportFonts = loadReportFonts()): Promise<Buffer> {
  return new Renderer(model, fonts).render();
}
