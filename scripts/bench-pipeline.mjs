// Pipeline benchmark: per-stage latency, model calls and token use for one or more builds.
//
// Usage (after `npm run build`):
//   node scripts/bench-pipeline.mjs --label <name> [--builds before=eval/.baseline-ui,after=packages]
//        [--docs short=apps/web/public/sample-lease.pdf,medium=...] [--runs 2] [--warm]
//        [--provider mock] [--populated 60]
//
//   --builds   name=dir pairs. "packages" means packages/*/dist; any other dir is a frozen copy laid out
//              like eval/.baseline-ui (node_modules/@fineprint/*). Builds run interleaved: for every
//              (document, run) each build scans back to back, so endpoint load affects them alike.
//              Environment overrides per build: name=dir+KEY=VALUE+KEY2=VALUE2
//              (e.g. single=packages+FINEPRINT_RANKER_BATCH=100).
//   --warm     after each cold scan, scan the same bytes again in the same store (content-hash cache).
//   --provider mock   no network: measures the pipeline's own overhead (parse, chunk, search, store I/O).
//   --populated N     pre-fill the store with N synthetic documents (as a long-used install would have),
//                     to measure how store size affects the per-scan overhead.
//
// Every scan runs in its own child process with a throwaway data directory (cold cache). The child
// wraps the OpenAI SDK's chat.completions.create to record each model call: which agent made it
// (from its system prompt), start/end time, prompt/completion/reasoning tokens and finish reason.
// Stage times come from the scan's own event timestamps.
//
// Output: eval/results/bench-<label>/{runs.json,summary.md}.
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const args = parseArgs(process.argv.slice(2));
loadEnv();

if (args.child) {
  await child();
  process.exit(0);
}

const label = args.label ?? "run";
const outDir = path.join(repo, "eval/results", `bench-${label}`);
mkdirSync(outDir, { recursive: true });
const builds = (args.builds ?? "current=packages").split(",").map((pair) => {
  const [name, rest] = [pair.slice(0, pair.indexOf("=")), pair.slice(pair.indexOf("=") + 1)];
  const [dir, ...overrides] = rest.split("+");
  const env = Object.fromEntries(overrides.map((o) => [o.slice(0, o.indexOf("=")), o.slice(o.indexOf("=") + 1)]));
  return { name, dir, env };
});
const docs = (
  args.docs ??
  [
    "short=apps/web/public/sample-lease.pdf",
    "medium=datasets/documents/residential-leases/medium/hud-model-lease-90105a.pdf",
    "long=datasets/documents/cuad-service-contracts/large/pareteumcorp-20081001-8-k-ex-99-1-2654808-ex-99-1-hosting-agreement.pdf",
  ].join(",")
)
  .split(",")
  .map((pair) => {
    const [size, file] = pair.split("=");
    return { size, file };
  });
const runs = Number(args.runs ?? 1);

const results = [];
const t0 = Date.now();
for (let r = 1; r <= runs; r++) {
  for (const doc of docs) {
    for (const build of builds) {
      const out = path.join(outDir, `${build.name}-${doc.size}-run${r}.json`);
      process.stdout.write(`run ${r} ${doc.size.padEnd(6)} ${build.name.padEnd(8)} … `);
      await runChild({ build: build.dir, file: doc.file, out, env: build.env });
      const res = existsSync(out) ? JSON.parse(readFileSync(out, "utf8")) : { status: "crashed" };
      results.push({ build: build.name, size: doc.size, run: r, ...res });
      console.log(
        `${res.status} ${(res.cold?.wall_ms / 1000).toFixed(1)}s, ${res.cold?.calls?.length ?? 0} calls, ` +
          `${res.cold?.tokens?.total ?? 0} tok, ${res.cold?.findings ?? 0} findings` +
          (res.warm ? `; warm ${(res.warm.wall_ms / 1000).toFixed(2)}s` : "")
      );
    }
  }
}
writeFileSync(path.join(outDir, "runs.json"), JSON.stringify({ label, builds, docs, runs, at: new Date().toISOString(), wall_s: Math.round((Date.now() - t0) / 1000), results }, null, 2));
writeFileSync(path.join(outDir, "summary.md"), summarize(results));
console.log(`\n${path.relative(repo, outDir)}/summary.md`);

// ================================================================== child: one document, one build

async function child() {
  const dataDir = mkdtempSync(path.join(os.tmpdir(), "fp-bench-"));
  process.env.FINEPRINT_DATA_DIR = dataDir;
  process.env.FINEPRINT_KNOWLEDGE_DIR = path.join(dataDir, "knowledge");
  if (args.provider) process.env.MODEL_PROVIDER = args.provider;

  const root = args.build === "packages" ? null : path.resolve(repo, args.build, "node_modules/@fineprint");
  const entry = (pkg) => (root ? path.join(root, pkg, "dist/index.js") : path.join(repo, "packages", pkg, "dist/index.js"));
  const a = await import(pathToFileURL(entry("agent")).href);

  // Record every model call made through the OpenAI SDK (same module instance the agent uses).
  const calls = [];
  const { Completions } = await import(pathToFileURL(path.join(repo, "node_modules/openai/resources/chat/completions/completions.mjs")).href);
  const original = Completions.prototype.create;
  Completions.prototype.create = function (body, options) {
    const start = Date.now();
    const system = body?.messages?.find((m) => m.role === "system")?.content ?? "";
    const call = { kind: kindOf(String(system)), start, max_tokens: body?.max_tokens, effort: body?.reasoning_effort ?? null };
    const p = original.call(this, body, options);
    p.then(
      (res) => {
        call.end = Date.now();
        call.prompt_tokens = res?.usage?.prompt_tokens ?? null;
        call.completion_tokens = res?.usage?.completion_tokens ?? null;
        call.reasoning_tokens = res?.usage?.completion_tokens_details?.reasoning_tokens ?? null;
        call.cached_tokens = res?.usage?.prompt_tokens_details?.cached_tokens ?? null;
        call.total_tokens = res?.usage?.total_tokens ?? null;
        call.finish_reason = res?.choices?.[0]?.finish_reason ?? null;
        calls.push(call);
      },
      (err) => {
        call.end = Date.now();
        call.error = String(err?.message ?? err).slice(0, 160);
        calls.push(call);
      }
    );
    return p;
  };

  const store = a.resetStoreForTests(dataDir);
  const knowledge = a.resetKnowledgeStoreForTests(path.join(dataDir, "knowledge"));
  if (args.populated) await populate(a, store, knowledge, Number(args.populated));
  const orch = new a.Orchestrator(store);
  const buffer = readFileSync(path.isAbsolute(args.file) ? args.file : path.join(repo, args.file));

  const one = async (tag) => {
    const before = calls.length;
    const t = Date.now();
    let res;
    let error = null;
    try {
      res = await orch.startScan({ ownerId: "bench", filename: path.basename(args.file), mime: "application/pdf", buffer });
      for (;;) {
        const st = await orch.getScanStatus(res.scan_id);
        if (st === "done" || st === "failed") break;
        await new Promise((r) => setTimeout(r, 50));
      }
    } catch (err) {
      error = String(err?.message ?? err);
    }
    const polled_ms = Date.now() - t;
    const events = res ? await orch.getEvents(res.scan_id) : [];
    // Response serialization: what GET /api/scans/:id does (load detail, drop page text, JSON-encode).
    const s0 = performance.now();
    const detail = res ? await orch.getScanDetail(res.scan_id) : null;
    const body = detail ? JSON.stringify({ ...detail, pages: undefined }) : "";
    const serialize_ms = performance.now() - s0;
    const mine = calls.slice(before);
    return {
      tag,
      status: detail?.scan.status ?? "failed",
      error: error ?? detail?.scan.error ?? null,
      wall_ms: events.length ? events.at(-1).ts - events[0].ts : polled_ms,
      polled_ms,
      serialize_ms: Math.round(serialize_ms * 10) / 10,
      response_bytes: body.length,
      findings: detail?.findings.length ?? 0,
      page_count: detail?.pages?.length ?? 0,
      stages: stagesOf(events, mine),
      calls: mine.map((c) => ({ ...c, start: c.start - (events[0]?.ts ?? t), end: c.end - (events[0]?.ts ?? t) })),
      tokens: tokenTotals(mine),
      events: events.map((e) => ({ t: e.ts - (events[0]?.ts ?? 0), agent: e.agent, type: e.type, message: e.message.slice(0, 140) })),
      finding_list: (detail?.findings ?? []).map((f) => ({ risk_type: f.risk_type, severity: f.severity, page: f.page, quote: f.quote, plain_english: f.plain_english })),
    };
  };

  const cold = await one("cold");
  const warm = args.warm ? await one("warm") : null;
  writeFileSync(args.out, JSON.stringify({ status: cold.status, file: args.file, build: args.build, provider: process.env.MODEL_PROVIDER, cold, warm }, null, 2));
}

function kindOf(system) {
  if (system.startsWith("You plan document searches")) return "planner";
  if (system.startsWith("You correct citations")) return "requote";
  if (system.startsWith("You are the Ranker")) return "ranker";
  if (system.startsWith("You are FinePrint Agent")) return "extract";
  return "other";
}

function tokenTotals(calls) {
  const sum = (k) => calls.reduce((s, c) => s + (typeof c[k] === "number" ? c[k] : 0), 0);
  return { prompt: sum("prompt_tokens"), completion: sum("completion_tokens"), reasoning: sum("reasoning_tokens"), cached: sum("cached_tokens"), total: sum("total_tokens") };
}

/**
 * Stage boundaries from the scan's events. Both builds emit the same agent/type pairs; the
 * "pages chosen" boundary is the extractor progress event carrying data.pagesSent.
 */
function stagesOf(events, calls) {
  if (!events.length) return {};
  const t0 = events[0].ts;
  const at = (pred) => events.find(pred)?.ts;
  const lastAt = (pred) => [...events].reverse().find(pred)?.ts;
  const span = (a, b) => (a !== undefined && b !== undefined ? b - a : null);
  const intakeEnd = at((e) => e.agent === "intake" && e.type === "finish");
  const parseStart = at((e) => e.agent === "parser" && e.type === "start");
  const connected = at((e) => e.agent === "parser" && /Connected to|in-process/.test(e.message));
  const parseEnd = at((e) => e.agent === "parser" && e.type === "finish");
  const exStart = at((e) => e.agent === "extractor" && e.type === "start");
  const chosen = at((e) => e.agent === "extractor" && typeof e.data?.pagesSent === "number" && e.type === "progress");
  const exEnd = lastAt((e) => e.agent === "extractor" && e.type === "finish");
  const vStart = at((e) => e.agent === "validator" && e.type === "start");
  const vEnd = lastAt((e) => e.agent === "validator" && e.type === "finish");
  const rStart = at((e) => e.agent === "ranker" && e.type === "start");
  const rEnd = lastAt((e) => e.agent === "ranker" && e.type === "finish");
  const llm = (kind) => calls.filter((c) => c.kind === kind).reduce((s, c) => s + ((c.end ?? c.start) - c.start), 0);
  const end = events.at(-1).ts;
  return {
    intake_ms: span(t0, intakeEnd),
    mcp_connect_ms: span(parseStart, connected),
    parse_ms: span(parseStart, parseEnd),
    planning_retrieval_ms: span(exStart, chosen),
    planner_llm_ms: llm("planner"),
    extraction_ms: span(chosen, exEnd),
    extract_llm_ms_sum: llm("extract"),
    verification_ms: span(vStart, vEnd),
    requote_llm_ms_sum: llm("requote"),
    ranker_ms: span(rStart, rEnd),
    ranker_llm_ms_sum: llm("ranker"),
    after_last_stage_ms: span(rEnd ?? vEnd ?? exEnd, end),
    total_ms: end - t0,
  };
}

/** N synthetic documents, chunked and stored the way real scans store them. */
async function populate(a, store, knowledge, n) {
  const filler = (i, p) =>
    `Synthetic document ${i} page ${p}. The tenant shall pay monthly rent of $1,${String(100 + p).padStart(3, "0")} on the first day of each month. ` +
    "A late fee applies when rent is past due. The security deposit may be forfeited if the tenant vacates without notice. ".repeat(18);
  for (let i = 0; i < n; i++) {
    const pdf = Buffer.from(`%PDF-synthetic-${i}`);
    const doc = await store.savePdf("other-owner", `synthetic-${i}.pdf`, "application/pdf", pdf);
    const pages = Array.from({ length: 12 }, (_, k) => ({ page: k + 1, text: filler(i, k + 1) }));
    await store.setPages(doc.id, pages);
    await knowledge.replaceDocumentChunks(doc.id, pages);
  }
}

// ================================================================== summary

function summarize(rows) {
  const lines = [`# Pipeline benchmark: ${label}`, "", `Generated ${new Date().toISOString()}. Provider: ${process.env.MODEL_PROVIDER ?? "mock"}${args.provider ? ` (forced ${args.provider})` : ""}. Runs: ${runs}.`, ""];
  const sizes = [...new Set(rows.map((r) => r.size))];
  const names = [...new Set(rows.map((r) => r.build))];
  const med = (xs) => {
    const v = xs.filter((x) => typeof x === "number").sort((p, q) => p - q);
    if (!v.length) return null;
    const m = Math.floor(v.length / 2);
    return v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2;
  };
  const s = (ms) => (ms == null ? "–" : (ms / 1000).toFixed(1));
  lines.push("## End to end (median of runs, seconds)", "", `| Document | ${names.join(" | ")} |`, `|---|${names.map(() => "---").join("|")}|`);
  for (const size of sizes) {
    lines.push(`| ${size} | ${names.map((n) => {
      const rs = rows.filter((r) => r.size === size && r.build === n && r.cold);
      const vals = rs.map((r) => r.cold.wall_ms);
      return `${s(med(vals))} (${vals.map((v) => s(v)).join(", ")})`;
    }).join(" | ")} |`);
  }
  lines.push("", "## Stages (median ms)", "");
  const keys = ["intake_ms", "mcp_connect_ms", "parse_ms", "planning_retrieval_ms", "planner_llm_ms", "extraction_ms", "extract_llm_ms_sum", "verification_ms", "requote_llm_ms_sum", "ranker_ms", "ranker_llm_ms_sum", "after_last_stage_ms", "total_ms"];
  for (const size of sizes) {
    lines.push(`### ${size}`, "", `| Stage | ${names.join(" | ")} |`, `|---|${names.map(() => "---:").join("|")}|`);
    for (const k of keys) {
      lines.push(`| ${k} | ${names.map((n) => {
        const v = med(rows.filter((r) => r.size === size && r.build === n && r.cold).map((r) => r.cold.stages?.[k]));
        return v == null ? "–" : Math.round(v).toLocaleString("en-US");
      }).join(" | ")} |`);
    }
    for (const [k, f] of [
      ["model calls", (r) => r.cold.calls.length],
      ["calls by agent", (r) => Object.entries(r.cold.calls.reduce((m, c) => ((m[c.kind] = (m[c.kind] ?? 0) + 1), m), {})).map(([a, b]) => `${a} ${b}`).join(", ")],
      ["prompt tokens", (r) => r.cold.tokens.prompt],
      ["completion tokens", (r) => r.cold.tokens.completion],
      ["reasoning tokens", (r) => r.cold.tokens.reasoning],
      ["total tokens", (r) => r.cold.tokens.total],
      ["findings", (r) => r.cold.findings],
      ["serialize ms", (r) => r.cold.serialize_ms],
      ["response bytes", (r) => r.cold.response_bytes],
      ["warm (cache hit) ms", (r) => r.warm?.wall_ms ?? "–"],
    ]) {
      lines.push(`| ${k} | ${names.map((n) => rows.filter((r) => r.size === size && r.build === n && r.cold).map(f).join(" / ")).join(" | ")} |`);
    }
    lines.push("");
  }
  return lines.join("\n");
}

// ================================================================== plumbing

function runChild({ build, file, out, env = {} }) {
  return new Promise((resolve) => {
    const extra = [];
    if (args.warm) extra.push("--warm", "1");
    if (args.provider) extra.push("--provider", args.provider);
    if (args.populated) extra.push("--populated", String(args.populated));
    const c = spawn(process.execPath, [fileURLToPath(import.meta.url), "--child", "1", "--build", build, "--file", file, "--out", out, ...extra], {
      cwd: repo,
      env: { ...process.env, ...env },
      stdio: ["ignore", "ignore", "inherit"],
    });
    c.on("exit", resolve);
  });
}

function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    if (!argv[i].startsWith("--")) continue;
    const key = argv[i].slice(2);
    const next = argv[i + 1];
    if (next === undefined || next.startsWith("--")) out[key] = true;
    else out[key] = argv[++i];
  }
  return out;
}

function loadEnv() {
  const file = path.join(repo, ".env");
  if (!existsSync(file)) return;
  for (const line of readFileSync(file, "utf8").split(/\r?\n/)) {
    const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/.exec(line);
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
  }
}
