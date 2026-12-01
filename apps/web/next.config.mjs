import path from "node:path";
import { fileURLToPath } from "node:url";
import nextEnv from "@next/env";

// Load the repo-root .env too. Next only reads .env files from apps/web, so without
// this MODEL_PROVIDER stays unset and the app silently falls back to the mock extractor.
const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
nextEnv.loadEnvConfig(rootDir);

/** @type {import('next').NextConfig} */
const nextConfig = {
  // A second dev server (e.g. a preview on another port) needs its own build folder.
  distDir: process.env.NEXT_DIST_DIR || ".next",
  outputFileTracingRoot: rootDir,
  transpilePackages: [
    "@fineprint/shared",
    "@fineprint/agent",
    "@fineprint/mcp-document",
    "@fineprint/mcp-mailbox",
  ],
  // pdfkit (PDF reports) reads its font-metric files from its own folder, so it must not be bundled.
  // tesseract.js (OCR) likewise loads its worker script, wasm core and English model from disk.
  serverExternalPackages: ["pdfjs-dist", "@modelcontextprotocol/sdk", "pdfkit", "tesseract.js", "@tesseract.js-data/eng"],
};

export default nextConfig;
