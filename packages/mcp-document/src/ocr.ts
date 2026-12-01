/**
 * OCR for pages whose text the PDF itself cannot give us:
 *  - fonts that draw every letter as a small image with no character mapping (the page decodes to
 *    dingbat soup; common in e-signed lease addenda and fee sheets), and
 *  - pages with no text layer at all (scanned paper).
 * The page is rendered with pdf.js and read with Tesseract (tesseract.js). The English model ships in
 * node_modules (@tesseract.js-data/eng), so nothing is downloaded and the page never leaves the machine.
 *
 * Best effort: when OCR is off, unavailable, over its time budget or reads nothing useful, the page
 * keeps its original text and is reported as unreadable, exactly as before.
 *
 * Settings (environment):
 *   FINEPRINT_OCR=off            turn OCR off
 *   FINEPRINT_OCR_MAX_PAGES=60   most pages to OCR in one document
 *   FINEPRINT_OCR_BUDGET_MS=90000 stop starting new pages after this long (keeps a parse well inside
 *                                the MCP call timeout)
 *   FINEPRINT_OCR_WORKERS=4      pages read in parallel (default: CPU cores - 1, at most 4)
 */

import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { findSensitiveSpans, type DocumentPage, type PageBox } from "@fineprint/shared";
import { isUnreadablePage } from "./readability.js";

/**
 * Render scale: 2 = 144 dpi. Measured on a 59-page lease: same ~92% confidence as 216 dpi on 8-point
 * fine print, about 1.4x faster (a dense two-column page takes 6-12 s per worker).
 */
const OCR_SCALE = 2;
/** Below this Tesseract mean confidence the result is treated as noise. */
const MIN_CONFIDENCE = 40;
const MIN_CHARS = 20;

export interface OcrSettings {
  enabled: boolean;
  maxPages: number;
  budgetMs: number;
  workers: number;
}

export function ocrSettings(env: NodeJS.ProcessEnv = process.env): OcrSettings {
  const num = (v: string | undefined, d: number) => {
    const n = Number(v);
    return v !== undefined && v !== "" && Number.isFinite(n) && n >= 0 ? n : d;
  };
  const cores = typeof os.availableParallelism === "function" ? os.availableParallelism() : os.cpus().length;
  return {
    enabled: (env.FINEPRINT_OCR ?? "on").toLowerCase() !== "off",
    maxPages: num(env.FINEPRINT_OCR_MAX_PAGES, 60),
    budgetMs: num(env.FINEPRINT_OCR_BUDGET_MS, 90_000),
    workers: Math.max(1, Math.floor(num(env.FINEPRINT_OCR_WORKERS, Math.min(4, cores - 1)))),
  };
}

const nonSpace = (s: string) => s.replace(/\s/g, "").length;

/** Pages OCR should try: undecodable text, or (almost) no text at all. */
export function needsOcr(text: string): boolean {
  return isUnreadablePage(text) || nonSpace(text) < MIN_CHARS;
}

/**
 * Folder of pdf.js's wasm decoders (JBIG2, JPEG 2000) as the URL pdf.js expects. Letter images in
 * the fonts above are JBIG2: without the decoder they render blank and OCR sees an empty page.
 */
export function pdfjsWasmUrl(): string | undefined {
  try {
    const pkg = createRequire(import.meta.url).resolve("pdfjs-dist/package.json");
    if (typeof pkg !== "string") return undefined;
    return path.join(path.dirname(pkg), "wasm").split(path.sep).join("/") + "/";
  } catch {
    return undefined;
  }
}

/** The parts of a pdf.js document OCR uses (pdf.js provides canvasFactory in Node via @napi-rs/canvas). */
export interface RenderablePdf {
  getPage(n: number): Promise<{
    getViewport(o: { scale: number }): { width: number; height: number };
    render(p: { canvas: unknown; viewport: unknown }): { promise: Promise<void> };
  }>;
  canvasFactory?: {
    create(w: number, h: number): { canvas: { encode(format: "png"): Promise<Uint8Array> } };
  };
}

interface Bbox {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}
interface OcrWord {
  text: string;
  bbox: Bbox;
}
interface OcrPage {
  confidence: number;
  blocks: Array<{ paragraphs: Array<{ lines: Array<{ words: OcrWord[] }> }> }> | null;
}
interface OcrWorker {
  recognize(image: Uint8Array, options?: object, output?: object): Promise<{ data: OcrPage }>;
  terminate(): Promise<unknown>;
}
type CreateWorker = (lang: string, oem: number, options: object) => Promise<OcrWorker>;

async function startWorker(): Promise<OcrWorker | null> {
  try {
    const tesseract = (await import("tesseract.js")) as unknown as {
      createWorker?: CreateWorker;
      default?: { createWorker?: CreateWorker };
    };
    const createWorker = tesseract.createWorker ?? tesseract.default?.createWorker;
    const engMod = (await import("@tesseract.js-data/eng")) as unknown as {
      default?: { langPath: string; gzip: boolean };
      langPath?: string;
      gzip?: boolean;
    };
    const eng = engMod.default ?? (engMod as { langPath: string; gzip: boolean });
    if (!createWorker || !eng?.langPath) return null;
    // OEM 1 = LSTM engine. cacheMethod "none": never write a model cache into the working directory.
    return await createWorker("eng", 1, { langPath: eng.langPath, gzip: eng.gzip, cacheMethod: "none" });
  } catch {
    return null;
  }
}

/** Page text from Tesseract's words (single spaces), plus each word's character range and line. */
function layoutText(data: OcrPage) {
  let text = "";
  const words: Array<{ start: number; end: number; bbox: Bbox; line: number }> = [];
  let line = 0;
  for (const block of data.blocks ?? []) {
    for (const para of block.paragraphs) {
      for (const l of para.lines) {
        line++;
        for (const w of l.words) {
          const t = w.text.replace(/\s+/g, "");
          if (!t) continue;
          if (text) text += " ";
          words.push({ start: text.length, end: text.length + t.length, bbox: w.bbox, line });
          text += t;
        }
      }
    }
  }
  return { text, words };
}

/** Boxes (page units) over the words each redaction span covers, one box per line. */
function redactBoxes(text: string, words: ReturnType<typeof layoutText>["words"], scale: number): PageBox[] {
  const boxes: PageBox[] = [];
  const r1 = (n: number) => Math.round(n * 10) / 10;
  for (const span of findSensitiveSpans(text)) {
    const byLine = new Map<number, Bbox>();
    for (const w of words) {
      if (w.end <= span.start || w.start >= span.end) continue;
      const b = byLine.get(w.line);
      byLine.set(
        w.line,
        b
          ? { x0: Math.min(b.x0, w.bbox.x0), y0: Math.min(b.y0, w.bbox.y0), x1: Math.max(b.x1, w.bbox.x1), y1: Math.max(b.y1, w.bbox.y1) }
          : { ...w.bbox }
      );
    }
    for (const b of byLine.values()) {
      boxes.push([r1(b.x0 / scale), r1(b.y0 / scale), r1((b.x1 - b.x0) / scale), r1((b.y1 - b.y0) / scale)]);
    }
  }
  return boxes;
}

/**
 * Replaces the text of unreadable or empty pages with OCR text where OCR reads something useful.
 * Returns new page objects (others are untouched) and the page numbers that were OCR'd.
 */
export async function ocrUnreadablePages(
  doc: RenderablePdf,
  pages: DocumentPage[],
  settings: OcrSettings = ocrSettings()
): Promise<{ pages: DocumentPage[]; ocrPages: number[] }> {
  const candidates = pages.filter((p) => needsOcr(p.text)).slice(0, settings.maxPages);
  const factory = doc.canvasFactory;
  if (!settings.enabled || !candidates.length || !factory) return { pages, ocrPages: [] };

  const started = Date.now();
  const count = Math.min(settings.workers, candidates.length);
  const workers = (await Promise.all(Array.from({ length: count }, () => startWorker()))).filter(
    (w): w is OcrWorker => w !== null
  );
  if (!workers.length) return { pages, ocrPages: [] };
  const replaced = new Map<number, DocumentPage>();
  let next = 0;

  const readPage = async (worker: OcrWorker, p: DocumentPage) => {
    const page = await doc.getPage(p.page);
    const viewport = page.getViewport({ scale: OCR_SCALE });
    const { canvas } = factory.create(Math.ceil(viewport.width), Math.ceil(viewport.height));
    await page.render({ canvas, viewport }).promise;
    const png = await canvas.encode("png");
    const { data } = await worker.recognize(png, {}, { text: true, blocks: true });
    const { text, words } = layoutText(data);
    if (data.confidence < MIN_CONFIDENCE || nonSpace(text) < MIN_CHARS || isUnreadablePage(text)) return;
    const boxes = redactBoxes(text, words, OCR_SCALE);
    replaced.set(p.page, { ...p, text, ocr: true, ...(boxes.length ? { redact_boxes: boxes } : {}) });
  };

  try {
    // Each worker takes the next page until none are left or the time budget is spent.
    await Promise.all(
      workers.map(async (worker) => {
        while (next < candidates.length && Date.now() - started <= settings.budgetMs) {
          const p = candidates[next++];
          try {
            await readPage(worker, p);
          } catch {
            // One page failing to render or read leaves it as it was; the rest still get OCR.
          }
        }
      })
    );
  } finally {
    await Promise.all(workers.map((w) => w.terminate().catch(() => {})));
  }
  return {
    pages: pages.map((p) => replaced.get(p.page) ?? p),
    ocrPages: [...replaced.keys()].sort((a, b) => a - b),
  };
}
