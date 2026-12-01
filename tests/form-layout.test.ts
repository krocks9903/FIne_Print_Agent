import { describe, it } from "node:test";
import assert from "node:assert/strict";
import PDFKit from "pdfkit";
import { placeFormFieldText, type PositionedText } from "@fineprint/shared";
import { parsePdfBuffer } from "@fineprint/mcp-document";

/** A pdf.js-style text item. Spaces carry no height, like pdf.js reports them. */
const t = (str: string, x: number, y: number, width: number, fontName = "F1", h = 10): PositionedText => ({
  str,
  transform: [h, 0, 0, h, x, y],
  width,
  height: str.trim() ? h : 0,
  fontName,
});
const join = (items: PositionedText[]) => items.map((i) => i.str).join(" ").replace(/\s+/g, " ").trim();

describe("placeFormFieldText", () => {
  it("puts a typed-in value back into the blank it is drawn in", () => {
    const items = [
      t("Your rent for the term is $", 50, 700, 120),
      t(" ", 170, 700, 80),
      t(".", 250, 700, 3),
      t("Rent is due on the 1st.", 50, 686, 110),
      t("12,600.00", 180, 701, 54, "F2"),
    ];
    const out = placeFormFieldText(items);
    assert.equal(join(out), "Your rent for the term is $ 12,600.00 . Rent is due on the 1st.");
    assert.equal(out.length, items.length);
    assert.deepEqual(new Set(out), new Set(items));
  });

  it("splits values printed on one line and places each, including one just before a line", () => {
    const items = [
      t("payable without demand in", 50, 714, 120),
      t("installments of $", 90, 700, 72),
      t(" ", 162, 700, 98),
      t("each.", 260, 700, 25),
      // "12" and "1,050.00" were typed as one line of the form layer, far apart.
      t("12", 72, 701, 12, "F2"),
      t(" ", 84, 701, 106, "F2"),
      t("1,050.00", 190, 701, 48, "F2"),
    ];
    assert.equal(
      join(placeFormFieldText(items)),
      "payable without demand in 12 installments of $ 1,050.00 each."
    );
  });

  it("never moves printed words forward into the values that surround them", () => {
    const items = [
      t("ends at noon the", 20, 700, 30),
      t(" ", 50, 700, 40),
      t("day of", 90, 700, 30),
      t(" ", 120, 700, 60),
      t(",", 180, 700, 3),
      t(" ", 183, 700, 40),
      t("(year).", 223, 700, 30),
      // Typed values on the same line: the printed "day of" and "," sit in their gaps.
      t("24th", 60, 701, 20, "F2"),
      t(" ", 80, 701, 70, "F2"),
      t("July", 150, 701, 20, "F2"),
      t(" ", 170, 701, 20, "F2"),
      t("2026", 190, 701, 24, "F2"),
    ];
    assert.equal(join(placeFormFieldText(items)), "ends at noon the 24th day of July , 2026 (year).");
  });

  it("leaves ordinary two-column text in its original order", () => {
    const items = [
      t("balconies and other shared spaces. Both", 50, 700, 200),
      t("residents have equal rights to use the", 50, 686, 200),
      // Right column, bold, on the same baselines, one gutter (2.5 font heights) away.
      t("are due. There is no grace period, and", 275, 700, 200, "F2"),
      t("by the 1st of the month is a breach.", 275, 686, 180, "F2"),
    ];
    const out = placeFormFieldText(items);
    assert.deepEqual(out, items);
  });

  it("returns pages without overlaid values unchanged", () => {
    const items = [t("Line one of the lease.", 50, 700, 100), t("Line two.", 50, 686, 40)];
    assert.deepEqual(placeFormFieldText(items), items);
  });
});

function buildFilledFormPdf(): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFKit({ compress: false, margin: 50 });
    const chunks: Buffer[] = [];
    doc.on("data", (c: Buffer) => chunks.push(c));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);
    doc.font("Helvetica").fontSize(10);
    doc.text("4. RENT. Your rent for the term is $", 50, 100, { lineBreak: false });
    doc.text(".", 330, 100, { lineBreak: false });
    doc.text("and is payable without demand in", 50, 114, { lineBreak: false });
    doc.text("installments of $", 90, 128, { lineBreak: false });
    doc.text("each.", 260, 128, { lineBreak: false });
    doc.text("A late fee of $50 applies after the 3rd.", 50, 142, { lineBreak: false });
    // Typed-in values drawn last in another font, the way flattened lease forms store them.
    doc.font("Courier").fontSize(10);
    doc.text("12,600.00", 250, 99, { lineBreak: false });
    doc.text("12", 72, 127, { lineBreak: false });
    doc.text("1,050.00", 190, 127, { lineBreak: false });
    doc.end();
  });
}

describe("parsePdfBuffer with a filled-in form", () => {
  it("reads the rent amount inside the rent clause", async () => {
    const { pages } = await parsePdfBuffer(await buildFilledFormPdf());
    const text = pages[0].text;
    assert.match(text, /Your rent for the term is \$ 12,600\.00 \./);
    assert.match(text, /without demand in 12 installments of \$ 1,050\.00 each\./);
    assert.match(text, /A late fee of \$50 applies after the 3rd\.$/);
  });
});
