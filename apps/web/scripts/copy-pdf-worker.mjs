// Copies pdf.js's worker from the installed pdfjs-dist into public/, so the browser PDF viewer
// loads a worker that always matches the library version (pdf.js refuses a mismatched worker).
// Runs before `next dev` and `next build`; the copy is gitignored.
import { copyFileSync, mkdirSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);
const pkg = path.dirname(require.resolve("pdfjs-dist/package.json"));
const from = path.join(pkg, "build", "pdf.worker.min.mjs");
const to = path.join(here, "..", "public", "pdf.worker.min.mjs");
mkdirSync(path.dirname(to), { recursive: true });
copyFileSync(from, to);
console.log(`pdf.js worker -> ${path.relative(process.cwd(), to)}`);
