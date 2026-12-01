/**
 * Regression tests for the changes made after the M3 feedback:
 * - the agent calls document_parse / document_search through the MCP server, not by direct import;
 * - the Ranker makes its own model call (critic + severity + order) under code-enforced limits;
 * - the model chooses the ReAct searches;
 * - retrieval changes what the extraction model reads (page selection + retrieval notes).
 */
import { after, describe, it } from "node:test";
import assert from "node:assert/strict";
import os from "node:os";
import path from "node:path";
import { mkdtemp } from "node:fs/promises";
import {
  NEUTRAL_EXPLANATION,
  Orchestrator,
  PLANNER_PERSONA,
  RANKER_PERSONA,
  connectMcpDocumentTools,
  extractRisksWithModel,
  getKnowledgeStore,
  isRepeatQuery,
  notesForPart,
  pagesForExtraction,
  resetKnowledgeStoreForTests,
  resetStoreForTests,
  retrievalNotes,
  runExtractorReasoning,
  runRankerAgent,
  type DocumentTools,
  type ProviderClient,
} from "@fineprint/agent";
import { parsePdfBuffer } from "@fineprint/mcp-document";
import type { DocumentPage, HandoffFinding, HandoffPayload } from "@fineprint/shared";
import { buildSimplePdf, FIXTURE_LEASE_LINES } from "./fixtures/pdf.js";

process.env.MODEL_PROVIDER = "mock";

type Reply = unknown | ((user: string) => unknown);

/** A model that answers by persona: planner, ranker, or anything else (extraction). Records every call. */
function byPersona(replies: { planner?: Reply[]; ranker?: Reply; extract?: Reply }) {
  const calls: Array<{ persona: "planner" | "ranker" | "extract"; user: string }> = [];
  let plannerTurn = 0;
  const provider: ProviderClient = {
    name: "nrp",
    model: "scripted",
    client: {
      chat: {
        completions: {
          create: async (req: { messages: Array<{ role: string; content: string }> }) => {
            const system = req.messages[0]?.content;
            const user = req.messages.at(-1)?.content ?? "";
            const persona = system === PLANNER_PERSONA ? "planner" : system === RANKER_PERSONA ? "ranker" : "extract";
            calls.push({ persona, user });
            let reply: Reply;
            if (persona === "planner") {
              const list = replies.planner ?? [{ thought: "done", queries: [], done: true }];
              reply = list[Math.min(plannerTurn++, list.length - 1)];
            } else if (persona === "ranker") {
              reply = replies.ranker ?? { items: [] };
            } else {
              reply = replies.extract ?? { findings: [] };
            }
            const value = typeof reply === "function" ? (reply as (u: string) => unknown)(user) : reply;
            return {
              choices: [{ message: { content: typeof value === "string" ? value : JSON.stringify(value) }, finish_reason: "stop" }],
              usage: { total_tokens: 50 },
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

describe("document tools go through the MCP server", () => {
  let tools: DocumentTools | null = null;
  after(async () => {
    await tools?.close();
  });

  it("starts fineprint-document over stdio and parses the same pages as the library", async () => {
    resetKnowledgeStoreForTests(await mkdtemp(path.join(os.tmpdir(), "fp-mcp-k-")));
    tools = await connectMcpDocumentTools();
    assert.equal(tools.transport, "mcp");
    assert.match(tools.label, /fineprint-document/);
    const pdf = await buildSimplePdf(FIXTURE_LEASE_LINES);
    const viaMcp = await tools.parse(pdf);
    const direct = await parsePdfBuffer(pdf);
    assert.deepEqual(viaMcp.pages, direct.pages);
    assert.equal(viaMcp.meta.pageCount, direct.meta.pageCount);
  });

  it("searches the chunks the agent wrote, through document_search", async () => {
    assert.ok(tools, "previous test connected");
    const pages: DocumentPage[] = [
      { page: 1, text: "Monthly rent is $1,850 and is due on the first day of each month." },
      { page: 2, text: "Tenant may terminate early only by paying an early termination fee of two months rent." },
    ];
    await getKnowledgeStore().replaceDocumentChunks("mcp-doc", pages);
    const hits = await tools!.search("mcp-doc", "early termination fee", 4);
    assert.ok(hits.length >= 1);
    assert.equal(hits[0].page, 2);
    assert.ok(hits[0].chunk_id && hits[0].text.includes("early termination"));
    assert.ok(hits[0].pattern_ids.includes("pat_early_term"));
  });

  it("a real scan reports the MCP server in its events and parses through it", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "fp-mcp-scan-"));
    resetKnowledgeStoreForTests(path.join(dir, "knowledge"));
    const orch = new Orchestrator(resetStoreForTests(dir));
    const res = await orch.createAndProcess({
      ownerId: "o",
      filename: "lease.pdf",
      mime: "application/pdf",
      buffer: await buildSimplePdf(FIXTURE_LEASE_LINES),
    });
    assert.equal(res.status, "done");
    const events = await orch.getEvents(res.scan_id);
    assert.ok(
      events.some((e) => /Connected to MCP server fineprint-document/.test(e.message)),
      events.map((e) => e.message).join("\n")
    );
    const parserDone = events.find((e) => e.agent === "parser" && e.type === "finish");
    assert.equal(parserDone?.data?.mcp, true);
    assert.ok(events.some((e) => e.agent === "extractor" && /document_search/.test(e.message)));
  });

  it("FINEPRINT_MCP=inprocess skips the server and says so", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "fp-mcp-off-"));
    resetKnowledgeStoreForTests(path.join(dir, "knowledge"));
    const orch = new Orchestrator(resetStoreForTests(dir));
    process.env.FINEPRINT_MCP = "inprocess";
    try {
      const res = await orch.createAndProcess({
        ownerId: "o",
        filename: "lease.pdf",
        mime: "application/pdf",
        buffer: await buildSimplePdf(FIXTURE_LEASE_LINES),
      });
      const events = await orch.getEvents(res.scan_id);
      assert.ok(events.some((e) => /in-process/.test(e.message)));
      assert.equal(events.find((e) => e.agent === "parser" && e.type === "finish")?.data?.mcp, false);
    } finally {
      delete process.env.FINEPRINT_MCP;
    }
  });
});

describe("the model chooses the ReAct searches", () => {
  const LONG: DocumentPage[] = Array.from({ length: 8 }, (_, i) => ({
    page: i + 1,
    text: "The parties agree to cooperate in good faith on scheduling and communications. ".repeat(4),
  }));
  LONG[4] = { page: 5, text: "Liquidated damages of $5,000 are owed if the Customer terminates for convenience. " + LONG[0].text };

  it("runs the queries the model picked, round by round, and stops when it says done", async () => {
    resetKnowledgeStoreForTests(await mkdtemp(path.join(os.tmpdir(), "fp-plan-")));
    const { provider, calls } = byPersona({
      planner: [
        { thought: "Service contracts often carry liquidated damages.", queries: ["liquidated damages", "late fee"], done: false },
        { thought: "Damages found on page 5; nothing else likely.", queries: ["liquidated damages"], done: true },
      ],
    });
    const ctx = await runExtractorReasoning("plan-doc", LONG, { provider });
    assert.equal(ctx.planner, "model");
    assert.deepEqual(ctx.queries, ["liquidated damages", "late fee"]);
    const planning = calls.filter((c) => c.persona === "planner");
    assert.equal(planning.length, 2, "second round ran, then stopped (repeat query only)");
    assert.match(planning[1].user, /"liquidated damages" → p5/, "round 2 sees round 1's observations");
    assert.ok(ctx.reasoning_trace.some((s) => s.action === 'document_search(document_id, query="liquidated damages")'));
    assert.ok(ctx.reasoning_trace.some((s) => s.thought === "Service contracts often carry liquidated damages."));
  });

  it("falls back to the default list, and says so, when the planner reply is unusable", async () => {
    resetKnowledgeStoreForTests(await mkdtemp(path.join(os.tmpdir(), "fp-plan-")));
    const { provider } = byPersona({ planner: ["not json at all"] });
    const ctx = await runExtractorReasoning("plan-doc-2", LONG, { provider });
    assert.equal(ctx.planner, "fallback");
    assert.ok(ctx.queries.length >= 6);
  });

  it("skips rewordings of earlier searches but keeps narrower new topics", () => {
    assert.equal(isRepeatQuery("early termination fee", ["termination fee"]), true);
    assert.equal(isRepeatQuery("arbitration provision", ["mandatory arbitration"]), true);
    assert.equal(isRepeatQuery("Mandatory Arbitration clause", ["mandatory arbitration"]), true);
    assert.equal(isRepeatQuery("rent increase", ["monthly rent"]), false);
    assert.equal(isRepeatQuery("late fee", ["security deposit", "auto renewal"]), false);
  });

  it("short documents get one planning round", async () => {
    resetKnowledgeStoreForTests(await mkdtemp(path.join(os.tmpdir(), "fp-plan-")));
    const { provider, calls } = byPersona({
      planner: [{ thought: "t", queries: ["late fee"], done: false }],
    });
    await runExtractorReasoning("short", LONG.slice(0, 3), { provider });
    assert.equal(calls.filter((c) => c.persona === "planner").length, 1);
  });
});

describe("retrieval changes what the extraction model reads", () => {
  it("narrows long documents to matched pages ±1 and puts retrieval notes in the prompt", async () => {
    resetKnowledgeStoreForTests(await mkdtemp(path.join(os.tmpdir(), "fp-notes-")));
    const filler = "The parties agree to cooperate in good faith on scheduling and communications. ".repeat(4);
    const pages: DocumentPage[] = Array.from({ length: 10 }, (_, i) => ({ page: i + 1, text: filler }));
    pages[6] = { page: 7, text: "A late fee of $40 applies when rent is past due. " + filler };
    const { provider, calls } = byPersona({
      planner: [{ thought: "Leases charge late fees.", queries: ["late fee past due"], done: true }],
    });
    const ctx = await runExtractorReasoning("notes-doc", pages, { provider });
    const sent = pagesForExtraction(ctx);
    assert.deepEqual(sent.map((p) => p.page), [6, 7, 8]);

    const notes = retrievalNotes(ctx);
    assert.ok(notes.get(7)?.includes("Late fee"), JSON.stringify([...notes]));
    assert.match(notesForPart([6, 7, 8], notes), /page 7: Late fee; matched searches: "late fee past due"/);
    assert.equal(notesForPart([1, 2], notes), "");

    await extractRisksWithModel(provider, sent, undefined, notes);
    const prompt = calls.find((c) => c.persona === "extract")?.user ?? "";
    assert.match(prompt, /Retrieval notes/);
    assert.match(prompt, /--- PAGE 7 ---/);
    assert.doesNotMatch(prompt, /--- PAGE 2 ---/);
  });
});

describe("the Ranker makes its own model call", () => {
  it("rewrites an explanation the critic flags and keeps quotes, pages and types", async () => {
    const { provider, calls } = byPersona({
      ranker: {
        items: [
          { id: 1, severity: "medium", explanation_ok: false, plain_english: "Rent paid more than five days late costs $75." },
          { id: 2, severity: "high", explanation_ok: true },
        ],
        order: [2, 1],
      },
    });
    const input = [
      finding({ plain_english: "You can pay rent whenever you like." }),
      finding({
        risk_type: "auto_renewal",
        severity: "high",
        quote: "This lease renews automatically for successive one-year terms.",
        plain_english: "The lease renews every year unless you stop it.",
        page: 2,
      }),
    ];
    const r = await runRankerAgent(payload(input), { provider });
    assert.equal(r.mode, "model");
    assert.equal(calls.filter((c) => c.persona === "ranker").length, 1);
    assert.equal(r.explanations_flagged, 1);
    assert.equal(r.explanations_rewritten, 1);
    const late = r.findings.find((f) => f.risk_type === "late_fee")!;
    assert.equal(late.plain_english, "Rent paid more than five days late costs $75.");
    assert.equal(late.quote, input[0].quote);
    assert.equal(late.page, 1);
    assert.equal(r.findings[0].risk_type, "auto_renewal", "high before medium");
  });

  it("refuses a rewrite that names an amount the quote does not contain", async () => {
    const { provider } = byPersona({
      ranker: { items: [{ id: 1, explanation_ok: false, plain_english: "Late rent costs you $750." }] },
    });
    const r = await runRankerAgent(payload([finding({ plain_english: "Rent is free." })]), { provider });
    assert.equal(r.rewrites_refused, 1);
    assert.ok(!/\$750/.test(r.findings[0].plain_english));
    assert.equal(r.findings[0].plain_english, NEUTRAL_EXPLANATION, "flagged and no usable rewrite: neutral line");
  });

  it("cannot lower severity, raise a scheduled payment, add findings or drop them", async () => {
    const { provider } = byPersona({
      ranker: {
        items: [
          { id: 1, severity: "low" },
          { id: 2, severity: "critical" },
          { id: 9, severity: "critical", plain_english: "An invented extra finding." },
        ],
        order: [9, 2, 1],
      },
    });
    const input = [
      finding({ risk_type: "early_termination", severity: "critical", quote: "Tenant may terminate early only by paying two months rent." }),
      finding({ risk_type: "payment_obligation", severity: "low", quote: "Monthly rent is $1,850 and is due on the first." }),
    ];
    const r = await runRankerAgent(payload(input), { provider });
    assert.equal(r.findings.length, 2);
    assert.equal(r.findings.find((f) => f.risk_type === "early_termination")?.severity, "critical");
    assert.equal(r.findings.find((f) => f.risk_type === "payment_obligation")?.severity, "low");
    assert.equal(r.severity_raised, 0);
    assert.deepEqual(r.findings.map((f) => f.quote).sort(), input.map((f) => f.quote).sort());
  });

  it("drops ungrounded findings before the model sees them", async () => {
    const { provider, calls } = byPersona({ ranker: { items: [{ id: 1 }] } });
    const r = await runRankerAgent(payload([finding({ grounded: false })]), { provider });
    assert.equal(r.findings.length, 0);
    assert.equal(calls.length, 0, "nothing to review, no model call");
  });

  it("falls back to the rules, and says so, when the reply is unusable", async () => {
    const { provider } = byPersona({ ranker: "the model rambled instead of answering" });
    const r = await runRankerAgent(payload([finding({ risk_type: "auto_renewal", severity: "medium" })]), { provider });
    assert.equal(r.mode, "rules-fallback");
    assert.equal(r.findings[0].severity, "high", "rule floor still applies");
  });

  it("uses the rules with the offline mock (no model client)", async () => {
    const r = await runRankerAgent(payload([finding()]), {
      provider: { name: "mock", model: "mock-extractor", client: null },
    });
    assert.equal(r.mode, "rules");
  });
});
