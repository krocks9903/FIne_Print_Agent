import { after, describe, it } from "node:test";
import assert from "node:assert/strict";
import PDFKit from "pdfkit";
import { createCanvas } from "@napi-rs/canvas";
import { needsOcr, ocrSettings, parsePdfBuffer } from "@fineprint/mcp-document";

/** Image-only PDF: the lines are pixels, like a scanned page, so the PDF has no text layer at all. */
async function buildScannedPdf(lines: string[]): Promise<Buffer> {
  // 1224 x 1584 px drawn onto a 612 x 792 pt page: 2 px per point.
  const canvas = createCanvas(1224, 1584);
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, 1224, 1584);
  ctx.fillStyle = "#000";
  ctx.font = "30px sans-serif";
  lines.forEach((line, i) => ctx.fillText(line, 100, 200 + i * 60));
  const png = await canvas.encode("png");
  return new Promise((resolve, reject) => {
    const doc = new PDFKit({ compress: false, margin: 0 });
    const chunks: Buffer[] = [];
    doc.on("data", (c: Buffer) => chunks.push(c));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);
    doc.image(png, 0, 0, { width: 612, height: 792 });
    doc.end();
  });
}

const LINES = [
  "RESIDENTIAL LEASE ADDENDUM",
  "A late fee of $75.00 is due if rent is paid after the 5th.",
  "Call the leasing office at (239) 555-0147 with questions.",
  "Lost gate cards are replaced for a fee of $50.00 each.",
];

describe("OCR for pages without readable text", () => {
  const saved = process.env.FINEPRINT_OCR;
  after(() => {
    if (saved === undefined) delete process.env.FINEPRINT_OCR;
    else process.env.FINEPRINT_OCR = saved;
  });

  it("reads a scanned page and records where redacted values sit", async () => {
    delete process.env.FINEPRINT_OCR;
    const { pages, meta } = await parsePdfBuffer(await buildScannedPdf(LINES));
    assert.deepEqual(meta.ocrPages, [1]);
    assert.equal(meta.empty, false);
    const page = pages[0];
    assert.equal(page.ocr, true);
    assert.match(page.text, /late fee of \$75\.00/);
    assert.match(page.text, /fee of \$50\.00 each/);
    // The phone number is on the third line: drawn at x=100px, baseline 320px = 50pt, 160pt.
    assert.equal(page.redact_boxes?.length, 1);
    const [left, top, width, height] = page.redact_boxes![0];
    assert.ok(left > 150 && left < 330, `left ${left}`);
    assert.ok(top > 140 && top < 165, `top ${top}`);
    assert.ok(width > 60 && width < 140, `width ${width}`);
    assert.ok(height > 5 && height < 25, `height ${height}`);
  });

  it("leaves the page alone when OCR is turned off", async () => {
    process.env.FINEPRINT_OCR = "off";
    const { pages, meta } = await parsePdfBuffer(await buildScannedPdf(LINES));
    assert.equal(meta.ocrPages, undefined);
    assert.equal(meta.empty, true);
    assert.equal(pages[0].ocr, undefined);
  });

  it("only tries pages with undecodable or no text", () => {
    assert.equal(needsOcr(""), true);
    assert.equal(needsOcr("✁✂✄☎✆✝✞✟✠✡☛☞✌✍✎✏✐✑✒✓✔✕✖✗✘✙✚✛✜✝✞✟✠✡☛☞✌✍✎✏✐✑✒"), true);
    assert.equal(needsOcr("The tenant shall pay rent of $1,050.00 on the first day of each month."), false);
  });

  it("reads its settings from the environment", () => {
    assert.equal(ocrSettings({ FINEPRINT_OCR: "off" }).enabled, false);
    const s = ocrSettings({ FINEPRINT_OCR_WORKERS: "2", FINEPRINT_OCR_MAX_PAGES: "5", FINEPRINT_OCR_BUDGET_MS: "1000" });
    assert.deepEqual(s, { enabled: true, maxPages: 5, budgetMs: 1000, workers: 2 });
  });
});
