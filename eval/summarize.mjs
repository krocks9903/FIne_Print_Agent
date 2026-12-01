// Combines every run under eval/results/ into eval/results/SUMMARY.md, grouped by build.
// Live-model recall varies from run to run, so builds are compared on all their runs (mean and range),
// not on a single run.
//
// Usage: node eval/summarize.mjs
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.join(path.resolve(path.dirname(fileURLToPath(import.meta.url)), ".."), "eval/results");
const BUILDS = [
  { name: "M3 build", test: (d) => d.startsWith("baseline-m3") },
  { name: "M4 round 1", test: (d) => d === "m4-round1" },
  { name: "M4 build", test: (d) => d === "m4" || /^m4-run\d+$/.test(d) },
  // baseline-ui* = the post-feedback build, frozen in eval/.baseline-ui before the performance work.
  { name: "Post-feedback build", test: (d) => /^feedback-run\d+$/.test(d) || /^baseline-ui(-run\d+)?$/.test(d) },
  { name: "Optimized build", test: (d) => /^after-ui(-run\d+)?$/.test(d) },
];

const runs = readdirSync(root)
  .filter((d) => existsSync(path.join(root, d, "results.json")))
  .map((d) => ({ dir: d, ...JSON.parse(readFileSync(path.join(root, d, "results.json"), "utf8")) }));

const num = (s) => Number(String(s).match(/-?\d+(\.\d+)?/)?.[0] ?? NaN);
const recallOf = (r) => {
  const m = /(\d+)\/(\d+)\s*=\s*(\d+)%/.exec(r.actual);
  return m ? { hit: +m[1], n: +m[2], pct: +m[3] } : null;
};
const stats = (xs) => {
  const v = xs.filter((x) => Number.isFinite(x));
  if (!v.length) return "—";
  const mean = Math.round(v.reduce((a, b) => a + b, 0) / v.length);
  return v.length === 1 ? `${mean}%` : `${mean}% (${Math.min(...v)}–${Math.max(...v)}%, ${v.length} runs)`;
};

const out = ["# Evaluation summary, all runs", "", `Generated ${new Date().toISOString()}.`, ""];
out.push("## Runs", "", "| Run folder | Build | Cases | Passed | Model | Started |", "|---|---|---|---|---|---|");
for (const r of runs) {
  const b = BUILDS.find((x) => x.test(r.dir))?.name ?? "?";
  out.push(`| ${r.dir} | ${b} | ${r.results.map((x) => x.id).join(",")} | ${r.passed}/${r.total} | ${r.model} | ${r.run_at} |`);
}

out.push("", "## Per case, by build", "", "| Case | " + BUILDS.map((b) => b.name).join(" | ") + " |", "|---|" + BUILDS.map(() => "---").join("|") + "|");
for (let id = 1; id <= 10; id++) {
  const cells = BUILDS.map((b) => {
    const rs = runs.filter((r) => b.test(r.dir)).map((r) => r.results.find((x) => x.id === id)).filter(Boolean);
    if (!rs.length) return "not run";
    const p = rs.filter((x) => x.pass).length;
    return `${p}/${rs.length} runs pass` + (id === 8 || id === 9 ? `; recall ${stats(rs.map((x) => recallOf(x)?.pct))}` : "");
  });
  const name = runs.flatMap((r) => r.results).find((x) => x.id === id)?.name ?? "";
  out.push(`| ${id} ${name} | ${cells.join(" | ")} |`);
}

out.push("", "## Case 9 recall by clause type (hits / labeled, summed over runs)", "");
const types = [...new Set(runs.flatMap((r) => Object.keys(r.results.find((x) => x.id === 9)?.detail?.byType ?? {})))];
out.push("| Clause type | " + BUILDS.map((b) => b.name).join(" | ") + " |", "|---|" + BUILDS.map(() => "---").join("|") + "|");
for (const t of types) {
  const cells = BUILDS.map((b) => {
    let hit = 0, n = 0;
    for (const r of runs.filter((r) => b.test(r.dir))) {
      const v = r.results.find((x) => x.id === 9)?.detail?.byType?.[t];
      if (v) { hit += v.hit; n += v.n; }
    }
    return n ? `${hit}/${n} = ${Math.round((hit / n) * 100)}%` : "—";
  });
  out.push(`| ${t} | ${cells.join(" | ")} |`);
}

out.push("", "## Run-wide metrics (summed over each build's runs)", "");
const keys = ["grounding_precision", "proposed", "dropped", "dropped_real_text", "requoted", "pages_repaired", "explanations_reset", "tokens", "tokens_per_page", "median_latency_short_docs_s"];
out.push("| Metric | " + BUILDS.map((b) => b.name).join(" | ") + " |", "|---|" + BUILDS.map(() => "---").join("|") + "|");
for (const k of keys) {
  const cells = BUILDS.map((b) => {
    const ms = runs.filter((r) => b.test(r.dir)).map((r) => r.metrics?.[k]).filter((v) => v !== undefined && v !== null);
    if (!ms.length) return "—";
    if (k === "grounding_precision") {
      const [ok, tot] = ms.reduce((a, s) => { const [x, y] = String(s).split("/").map(Number); return [a[0] + x, a[1] + y]; }, [0, 0]);
      return `${ok}/${tot}`;
    }
    if (k === "tokens_per_page" || k === "median_latency_short_docs_s") return ms.map(num).join(", ");
    return String(ms.map(num).reduce((a, x) => a + x, 0));
  });
  out.push(`| ${k} | ${cells.join(" | ")} |`);
}
out.push("");
writeFileSync(path.join(root, "SUMMARY.md"), out.join("\n"));
console.log(out.join("\n"));
