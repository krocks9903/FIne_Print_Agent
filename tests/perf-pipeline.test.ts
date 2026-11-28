/**
 * Performance changes to the scan pipeline, and the guarantees they must keep:
 * - the Ranker no longer regenerates explanations its critic accepts;
 * - findings are reviewed in parallel batches, with every code-enforced Ranker guard intact;
 * - the Ranker starts on verified first-pass findings while the re-quote pass runs, and never sees
 *   an unverified quote;
 * - cache hits need the same bytes, the same owner and the same analysis configuration, and reuse
 *   stored pages instead of parsing again.
 */
import { afterEach, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  Orchestrator,
  PIPELINE_VERSION,
  RANKER_BATCH,
  RANKER_PERSONA,
  REQUOTE_PERSONA,
  analysisConfig,
  analysisKey,
  mergeRankerResults,
  resetKnowledgeStoreForTests,
  resetStoreForTests,
  resolveProvider,
  runRankerAgent,
  type ProviderClient,
} from "@fineprint/agent";
import type { HandoffFinding, HandoffPayload } from "@fineprint/shared";
import { buildSimplePdf } from "./fixtures/pdf.js";

process.env.FINEPRINT_MCP = "inprocess";

interface Call {
  persona: "ranker" | "requote" | "extract" | "planner";
  user: string;
  start: number;
  end: number;
}

/** A scripted model: replies by persona, optional per-persona delay, records call timing. */
function scripted(replies: Partial<Record<Call["persona"], unknown | ((user: string) => unknown)>>, delays: Partial<Record<Call["persona"], number>> = {}) {
  const calls: Call[] = [];
  const provider: ProviderClient = {
    name: "nrp",
    model: "scripted",
    client: {
      chat: {
        completions: {
          create: async (req: { messages: Array<{ role: string; content: string }> }) => {
            const system = req.messages[0]?.content ?? "";
            const user = req.messages.at(-1)?.content ?? "";
            const persona: Call["persona"] =
              system === RANKER_PERSONA ? "ranker" : system === REQUOTE_PERSONA ? "requote" : system.startsWith("You plan") ? "planner" : "extract";
            const call: Call = { persona, user, start: Date.now(), end: 0 };
            calls.push(call);
            await new Promise((r) => setTimeout(r, delays[persona] ?? 0));
            const r = replies[persona] ?? (persona === "planner" ? { thought: "done", queries: [], done: true } : { items: [], findings: [] });
            const value = typeof r === "function" ? (r as (u: string) => unknown)(user) : r;
            call.end = Date.now();
            return {
              choices: [{ message: { content: typeof value === "string" ? value : JSON.stringify(value) }, finish_reason: "stop" }],
              usage: { total_tokens: 10 },
            };
          },
        },
      },
    } as unknown as ProviderClient["client"],
  };
  return { provider, calls };
}

const finding = (over: Partial<HandoffFinding> = {}): HandoffFinding => ({
  risk_type: "late_fee",
  severity: "medium",
  plain_english: "Paying late costs money.",
  quote: "A late fee of $75 applies if rent is more than five days past due.",
  page: 1,
  grounded: true,
  ...over,
});

const payload = (findings: HandoffFinding[]): HandoffPayload => ({
  document_id: "d",
  scan_id: "s",
  prompt_version: "test",
  extractor_model: "scripted",
  reasoning_trace: [],
  findings,
});

/** Ranker reply accepting every finding; optionally rewrites (which must be ignored). */
const acceptAll = (rewrite?: string) => (user: string) => {
  const items = JSON.parse(user.slice(user.indexOf("["))) as Array<{ id: number }>;
  return { items: items.map((i) => ({ id: i.id, explanation_ok: true, ...(rewrite ? { plain_english: rewrite } : {}) })), order: items.map((i) => i.id).reverse() };
};

describe("Ranker: no regeneration of explanations the critic accepts", () => {
  it("ignores a rewrite of an explanation marked ok, and counts it", async () => {
    const { provider } = scripted({ ranker: acceptAll("A different wording of the same thing.") });
    const r = await runRankerAgent(payload([finding()]), { provider });
    assert.equal(r.findings[0].plain_english, "Paying late costs money.");
    assert.equal(r.explanations_rewritten, 0);
    assert.equal(r.rewrites_unrequested, 1);
  });

  it("asks the model for rewrites only when the critic rejects", () => {
    assert.match(RANKER_PERSONA, /Include plain_english only for items with explanation_ok false/);
  });
});

describe("Ranker: parallel batches", () => {
  const many = (n: number) =>
    Array.from({ length: n }, (_, i) =>
      finding({
        risk_type: i % 3 === 0 ? "payment_obligation" : i % 3 === 1 ? "fee_trap" : "auto_renewal",
        severity: i % 3 === 0 ? "low" : i % 3 === 1 ? "medium" : "high",
        quote: `Clause number ${i} says the tenant pays a fee of $${10 + i} each time.`,
        page: 1 + (i % 4),
      })
    );

  it(`splits more than ${RANKER_BATCH} findings into parallel calls and keeps every finding and quote`, async () => {
    const { provider, calls } = scripted({ ranker: acceptAll() }, { ranker: 40 });
    const input = many(14);
    const r = await runRankerAgent(payload(input), { provider });
    const rankerCalls = calls.filter((c) => c.persona === "ranker");
    assert.equal(rankerCalls.length, Math.ceil(14 / RANKER_BATCH));
    assert.equal(r.calls, rankerCalls.length);
    const sizes = rankerCalls.map((c) => (JSON.parse(c.user.slice(c.user.indexOf("["))) as unknown[]).length);
    assert.ok(Math.max(...sizes) - Math.min(...sizes) <= 1, `balanced batches, got ${sizes}`);
    // Batches overlap in time (they run in parallel).
    assert.ok(rankerCalls[1].start < rankerCalls[0].end, "second batch starts before the first ends");
    assert.equal(r.findings.length, 14);
    assert.deepEqual(r.findings.map((f) => f.quote).sort(), input.map((f) => f.quote).sort());
    // Final order still follows severity.
    const rank = { critical: 3, high: 2, medium: 1, low: 0 } as const;
    for (let i = 1; i < r.findings.length; i++) assert.ok(rank[r.findings[i - 1].severity] >= rank[r.findings[i].severity]);
  });

  it("one unusable batch: its findings get the rules, the rest keep the model review", async () => {
    let n = 0;
    const { provider } = scripted({ ranker: (user: string) => (n++ === 0 ? "rambling, not JSON" : acceptAll()(user)) });
    const input = many(RANKER_BATCH + 2);
    const r = await runRankerAgent(payload(input), { provider });
    assert.equal(r.mode, "model-partial");
    assert.equal(r.findings.length, input.length);
    const renewal = r.findings.filter((f) => f.risk_type === "auto_renewal");
    assert.ok(renewal.every((f) => f.severity === "high"), "rule floors still apply");
  });

  it("merging keeps severity order and sums the counters", () => {
    const a = { findings: [finding({ severity: "medium" })], mode: "model", severity_raised: 1, explanations_rewritten: 0, explanations_flagged: 0, rewrites_refused: 0, rewrites_unrequested: 0, calls: 1, tokens: 5 } as const;
    const b = { findings: [finding({ severity: "high", quote: "Another clause with a fee of $40 each time." })], mode: "model", severity_raised: 0, explanations_rewritten: 1, explanations_flagged: 1, rewrites_refused: 0, rewrites_unrequested: 0, calls: 1, tokens: 7 } as const;
    const m = mergeRankerResults(payload([]), [{ ...a, handoff: payload([]) }, { ...b, handoff: payload([]) }]);
    assert.deepEqual(m.findings.map((f) => f.severity), ["high", "medium"]);
    assert.equal(m.calls, 2);
    assert.equal(m.tokens, 12);
    assert.equal(m.mode, "model");
  });
});

describe("orchestrator: Ranker overlaps the re-quote pass", () => {
  let dir: string;
  beforeEach(async () => {
    dir = await mkdtemp(path.join(os.tmpdir(), "fp-perf-"));
    resetKnowledgeStoreForTests(path.join(dir, "knowledge"));
  });

  it("reviews verified findings while re-quoting, then the re-quoted ones; never an unverified quote", async () => {
    const pdf = await buildSimplePdf([
      "RESIDENTIAL LEASE AGREEMENT",
      "A late fee of $50 applies if rent is more than five days past due.",
      "Tenant shall pay a returned-payment charge of $40 for every check that is not honored.",
    ]);
    const { provider, calls } = scripted(
      {
        extract: {
          findings: [
            { risk_type: "late_fee", severity: "medium", plain_english: "Late rent costs $50.", quote: "A late fee of $50 applies if rent is more than five days past due.", page: 1 },
            // Paraphrased: refused by the citation check, then re-quoted.
            { risk_type: "fee_trap", severity: "medium", plain_english: "A bounced check costs $40.", quote: "Tenant pays $40 when a check bounces.", page: 1 },
          ],
        },
        requote: { items: [{ id: 1, quote: "Tenant shall pay a returned-payment charge of $40 for every check that is not honored.", plain_english: "A bounced check costs $40." }] },
        ranker: acceptAll(),
      },
      { requote: 100, ranker: 300 }
    );
    const store = resetStoreForTests(dir);
    const orch = new Orchestrator(store, () => provider);
    const res = await orch.createAndProcess({ ownerId: "o1", filename: "l.pdf", mime: "application/pdf", buffer: pdf });
    assert.equal(res.status, "done");

    const requote = calls.find((c) => c.persona === "requote")!;
    const rankers = calls.filter((c) => c.persona === "ranker");
    assert.equal(rankers.length, 2, "first-pass review + re-quoted review");
    assert.ok(rankers[0].start < requote.end, "the Ranker started before re-quoting finished");
    assert.ok(rankers[1].start < rankers[0].end, "the re-quoted review does not wait for the first review");
    assert.match(rankers[0].user, /late fee of \$50/);
    assert.doesNotMatch(rankers[0].user, /bounces/, "the refused paraphrase never reaches the Ranker");
    assert.match(rankers[1].user, /returned-payment charge of \$40/);

    const detail = await orch.getScanDetail(res.scan_id);
    assert.deepEqual(detail!.findings.map((f) => f.risk_type).sort(), ["fee_trap", "late_fee"]);
  });
});

describe("content-hash cache: same bytes, same owner, same analysis configuration", () => {
  let dir: string;
  const saved = { ...process.env };
  beforeEach(async () => {
    dir = await mkdtemp(path.join(os.tmpdir(), "fp-cache-"));
    resetKnowledgeStoreForTests(path.join(dir, "knowledge"));
    process.env.MODEL_PROVIDER = "mock";
  });
  afterEach(() => {
    process.env = { ...saved };
  });

  const pdf = () => buildSimplePdf(["LEASE", "A late fee of $50 applies if rent is more than five days past due."]);

  it("reuses the verified result and stored pages without parsing again", async () => {
    const store = resetStoreForTests(dir);
    const orch = new Orchestrator(store);
    const buf = await pdf();
    const first = await orch.createAndProcess({ ownerId: "o1", filename: "a.pdf", mime: "application/pdf", buffer: buf });
    const second = await orch.createAndProcess({ ownerId: "o1", filename: "a.pdf", mime: "application/pdf", buffer: buf });
    assert.equal(first.cache_hit, false);
    assert.equal(second.cache_hit, true);
    const events = await orch.getEvents(second.scan_id);
    assert.ok(!events.some((e) => e.agent === "parser"), "no parse on a cache hit");
    const d1 = await orch.getScanDetail(first.scan_id);
    const d2 = await orch.getScanDetail(second.scan_id);
    assert.deepEqual(d2!.findings.map((f) => f.quote), d1!.findings.map((f) => f.quote));
    assert.equal(d2!.pages?.length, d1!.pages?.length);
  });

  it("never reuses another owner's result", async () => {
    const store = resetStoreForTests(dir);
    const orch = new Orchestrator(store);
    const buf = await pdf();
    await orch.createAndProcess({ ownerId: "o1", filename: "a.pdf", mime: "application/pdf", buffer: buf });
    const other = await orch.createAndProcess({ ownerId: "o2", filename: "a.pdf", mime: "application/pdf", buffer: buf });
    assert.equal(other.cache_hit, false);
  });

  it("does not reuse a result made with different analysis settings", async () => {
    const store = resetStoreForTests(dir);
    const orch = new Orchestrator(store);
    const buf = await pdf();
    await orch.createAndProcess({ ownerId: "o1", filename: "a.pdf", mime: "application/pdf", buffer: buf });
    process.env.FINEPRINT_RETRIEVAL = "full";
    const changed = await orch.createAndProcess({ ownerId: "o1", filename: "a.pdf", mime: "application/pdf", buffer: buf });
    assert.equal(changed.cache_hit, false);
  });

  it("the key covers prompt version, pipeline version, model and settings", () => {
    const p = resolveProvider({ MODEL_PROVIDER: "mock" } as NodeJS.ProcessEnv);
    const base = analysisConfig(p, {} as NodeJS.ProcessEnv);
    assert.equal(base.pipeline_version, PIPELINE_VERSION);
    const k = analysisKey(base);
    assert.equal(k, analysisKey(analysisConfig(p, {} as NodeJS.ProcessEnv)), "stable");
    for (const change of [{ model: "other" }, { prompt_version: "x" }, { pipeline_version: "y" }, { retrieval: "full" }, { requote: "off" }]) {
      assert.notEqual(analysisKey({ ...base, ...change }), k, JSON.stringify(change));
    }
  });
});
