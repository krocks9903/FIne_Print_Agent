// Copies pdf.js's worker and wasm decoders from the installed pdfjs-dist into public/, so the browser
// PDF viewer loads files that always match the library version (pdf.js refuses a mismatched worker).
// The wasm decoders draw JBIG2/JPEG 2000 images; some lease forms draw every letter as a JBIG2
// image, and without the decoder those words render blank.
// Runs before `next dev` and `next build`; the copies are gitignored.
import { copyFileSync, mkdirSync, readdirSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);
const pkg = path.dirname(require.resolve("pdfjs-dist/package.json"));
const pub = path.join(here, "..", "public");

const from = path.join(pkg, "build", "pdf.worker.min.mjs");
const to = path.join(pub, "pdf.worker.min.mjs");
mkdirSync(path.dirname(to), { recursive: true });
copyFileSync(from, to);
console.log(`pdf.js worker -> ${path.relative(process.cwd(), to)}`);

const wasmFrom = path.join(pkg, "wasm");
const wasmTo = path.join(pub, "pdfjs-wasm");
mkdirSync(wasmTo, { recursive: true });
const copied = readdirSync(wasmFrom).filter((f) => !f.startsWith("LICENSE"));
for (const f of copied) copyFileSync(path.join(wasmFrom, f), path.join(wasmTo, f));
console.log(`pdf.js wasm decoders (${copied.length} files) -> ${path.relative(process.cwd(), wasmTo)}`);
