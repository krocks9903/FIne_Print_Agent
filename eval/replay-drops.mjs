// Measures the M4 citation-check changes on the SAME model output: every quote the M3 build
// refused in an evaluation run is re-checked with the current validator (typography folding +
// page repair). It also counts shown findings whose explanation names an amount the quote lacks.
//
// Usage (after `npm run build`): node eval/replay-drops.mjs eval/results/baseline-m3-run2
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const agent = await import(pathToFileURL(path.join(repo, "packages/agent/dist/index.js")).href);
const dir = path.resolve(process.argv[2] ?? "eval/results/baseline-m3-run2", "scans");

const byReason = {};
let refused = 0, keptNow = 0, repaired = 0, shown = 0, addsAmount = 0;
// Same document set as the evaluation: the 111-page maintenance agreement is left out.
const skip = (x) => x.includes("@retrieved") || x.includes("maintenance-agreement1");
for (const f of readdirSync(dir).filter((x) => x.endsWith(".json") && !skip(x))) {
  const s = JSON.parse(readFileSync(path.join(dir, f), "utf8"));
  if (!s.pages?.length) continue;
  for (const d of s.dropped ?? []) {
    refused++;
    const r = (byReason[d.reason] ??= { refused: 0, keptNow: 0 });
    r.refused++;
    const check = agent.validateCitationsDetailed(
      [{ risk_type: "other", severity: "low", plain_english: "replay", quote: d.quote, page: d.page }],
      s.pages
    );
    if (check.kept.length) {
      keptNow++;
      r.keptNow++;
      repaired += check.pagesRepaired;
    }
  }
  for (const x of s.findings ?? []) {
    shown++;
    if (agent.explanationAddsAmount(x.plain_english ?? "", x.quote ?? "")) addsAmount++;
  }
}
console.log(JSON.stringify({ run: path.dirname(dir), refused, keptNow, ofWhichPageRepaired: repaired, byReason, shown, explanationsAddingAmount: addsAmount }, null, 2));
