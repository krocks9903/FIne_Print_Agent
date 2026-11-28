import { describe, it } from "node:test";
import assert from "node:assert/strict";
import os from "node:os";
import path from "node:path";
import { mkdtemp } from "node:fs/promises";
import {
  explanationAddsAmount,
  foldTypography,
  pagesForExtraction,
  PLANNER_PERSONA,
  resetKnowledgeStoreForTests,
  runExtractorAgent,
  runRankerAgent,
  runExtractorReasoning,
  validateCitationsDetailed,
  type ProviderClient,
} from "@fineprint/agent";
import type { DocumentPage, RiskFinding } from "@fineprint/shared";

const HUD_P2: DocumentPage = {
  page: 2,
  text:
    "If the Tenant does not pay the full amount of the rent shown in paragraph 3 by the end of the 5th day of the month, " +
    "the Landlord may Collect a fee of $5 on the 6th day of the month. Thereafter, the Landlord may collect $1 for each " +
    "additional day the rent remains unpaid during the month it is due. The HUD-approved market rent applies.",
};

const finding = (quote: string, extra: Partial<RiskFinding> = {}): RiskFinding => ({
  risk_type: "late_fee",
  severity: "medium",
  plain_english: "Paying late costs money.",
  quote,
  page: 2,
  ...extra,
});

/**
 * A provider whose model answers each extraction / re-quote call with the next canned reply.
 * Search-planning calls get "no searches, done" and are not counted in `calls`.
 */
function scripted(replies: unknown[]): ProviderClient & { calls: string[] } {
  const calls: string[] = [];
  return {
    name: "nrp",
    model: "scripted",
    calls,
    client: {
      chat: {
        completions: {
          create: async (req: { messages: Array<{ role: string; content: string }> }) => {
            if (req.messages[0]?.content === PLANNER_PERSONA) {
              return {
                choices: [{ message: { content: JSON.stringify({ thought: "t", queries: [], done: true }) }, finish_reason: "stop" }],
                usage: { total_tokens: 10 },
              };
            }
            calls.push(req.messages.map((m) => m.content).join(" "));
            const reply = replies[Math.min(calls.length - 1, replies.length - 1)];
            return {
              choices: [{ message: { content: JSON.stringify(reply) }, finish_reason: "stop" }],
              usage: { total_tokens: 100 },
            };
          },
        },
      },
    } as unknown as ProviderClient["client"],
  };
}

describe("M4 citation matching: typography", () => {
  it("folds non-breaking hyphens and curly quotes one for one", () => {
    const s = "HUD‑approved “market” rent — tenant’s";
    const folded = foldTypography(s);
    assert.equal(folded, "HUD-approved \"market\" rent - tenant's");
    assert.equal(folded.length, s.length);
  });

  it("keeps a quote the model typed with U+2011 where the PDF has a plain hyphen", () => {
    const { kept, dropped } = validateCitationsDetailed(
      [finding("The HUD‑approved market rent applies.")],
      [HUD_P2]
    );
    assert.equal(dropped.length, 0);
    // The stored quote is the document's own text, not the model's rendition.
    assert.equal(kept[0].quote, "The HUD-approved market rent applies.");
  });

  it("still drops a quote with an invented amount", () => {
    const { kept } = validateCitationsDetailed(
      [finding("the Landlord may Collect a fee of $50 on the 6th day of the month")],
      [HUD_P2]
    );
    assert.equal(kept.length, 0);
  });
});

describe("M4 page repair", () => {
  const P8: DocumentPage = {
    page: 8,
    text: "If the Tenant does not advise the Landlord of these interim changes, the Landlord may increase the Tenant's rent to the HUD-approved market rent.",
  };
  const P9: DocumentPage = { page: 9, text: "Assistance may subsequently be reinstated if the Tenant submits the income data." };

  it("moves a verbatim quote cited with a paragraph number to the one page that has it", () => {
    const quote = "the Landlord may increase the Tenant's rent to the HUD-approved market rent.";
    const { kept, pagesRepaired } = validateCitationsDetailed([finding(quote, { page: 16 })], [HUD_P2, P8, P9]);
    assert.equal(kept.length, 1);
    assert.equal(kept[0].page, 8);
    assert.equal(pagesRepaired, 1);
  });

  it("does not guess when the quote is on more than one other page", () => {
    const twin: DocumentPage = { page: 10, text: P8.text };
    const quote = "the Landlord may increase the Tenant's rent to the HUD-approved market rent.";
    const { kept, dropped } = validateCitationsDetailed([finding(quote, { page: 16 })], [P8, P9, twin]);
    assert.equal(kept.length, 0);
    assert.equal(dropped[0].reason, "page missing or unreadable");
  });
});

describe("M4 plain-English amount guard", () => {
  it("detects amounts the quote does not contain", () => {
    assert.equal(explanationAddsAmount("Late rent costs $5, then $1 a day.", "a fee of $5 ... collect $1 for each"), false);
    assert.equal(explanationAddsAmount("Late rent costs $1,000.00.", "a fee of $1000"), false);
    assert.equal(explanationAddsAmount("Late rent costs $50.", "a fee of $5 on the 6th day"), true);
    assert.equal(explanationAddsAmount("Interest is 18%.", "interest at 18 % per year"), false);
  });

  it("replaces an explanation that invents an amount but keeps the grounded quote", () => {
    const { kept, explanationsReset } = validateCitationsDetailed(
      [finding("the Landlord may Collect a fee of $5 on the 6th day of the month", { plain_english: "You pay $500 if late." })],
      [HUD_P2]
    );
    assert.equal(kept.length, 1);
    assert.equal(explanationsReset, 1);
    assert.ok(!/\$500/.test(kept[0].plain_english));
  });
});

describe("M4 re-quote loop", () => {
  it("recovers a paraphrased quote when the model copies the real sentence on retry", async () => {
    resetKnowledgeStoreForTests(await mkdtemp(path.join(os.tmpdir(), "fp-m4-")));
    const provider = scripted([
      { findings: [finding("Landlord collects a $5 fee on the 6th day ... then $1 per day")] },
      { items: [{ id: 1, quote: "the Landlord may Collect a fee of $5 on the 6th day of the month", plain_english: "A $5 late fee starts on the 6th." }] },
    ]);
    const handoff = await runExtractorAgent({ documentId: "d1", scanId: "s1", pages: [HUD_P2], provider });
    assert.equal(provider.calls.length, 2, "one extraction call and one re-quote call");
    assert.match(provider.calls[1], /not found on the page exactly as written/, "re-quote says why it was refused");
    assert.equal(handoff.findings.length, 1);
    assert.equal(handoff.dropped_quotes?.length, 0);
    assert.match(handoff.findings[0].quote, /^the Landlord may Collect a fee of \$5/);
  });

  it("keeps the drop when the retry still does not match the page", async () => {
    resetKnowledgeStoreForTests(await mkdtemp(path.join(os.tmpdir(), "fp-m4-")));
    const provider = scripted([
      { findings: [finding("Tenant pays a $99999 early termination fee.", { risk_type: "early_termination" })] },
      { items: [{ id: 1, quote: "Tenant pays a $99999 early termination fee.", plain_english: "Ending early costs $99999." }] },
    ]);
    const handoff = await runExtractorAgent({ documentId: "d2", scanId: "s2", pages: [HUD_P2], provider });
    const { findings } = await runRankerAgent(handoff);
    assert.equal(findings.length, 0);
    assert.equal(handoff.dropped_quotes?.length, 1);
  });

  it("can be turned off", async () => {
    resetKnowledgeStoreForTests(await mkdtemp(path.join(os.tmpdir(), "fp-m4-")));
    process.env.FINEPRINT_REQUOTE = "off";
    try {
      const provider = scripted([{ findings: [finding("a paraphrase that is not on the page at all")] }]);
      await runExtractorAgent({ documentId: "d3", scanId: "s3", pages: [HUD_P2], provider });
      assert.equal(provider.calls.length, 1);
    } finally {
      delete process.env.FINEPRINT_REQUOTE;
    }
  });
});

describe("M4 retrieval-narrowed extraction (case 10)", () => {
  it("sends matched pages plus neighbors on long documents by default, every page with FINEPRINT_RETRIEVAL=full", async () => {
    resetKnowledgeStoreForTests(await mkdtemp(path.join(os.tmpdir(), "fp-m4-")));
    const filler = "The parties agree to cooperate in good faith on scheduling and communications. ".repeat(6);
    const pages: DocumentPage[] = Array.from({ length: 12 }, (_, i) => ({ page: i + 1, text: filler }));
    pages[6] = { page: 7, text: "A late fee of $40 applies when rent is past due. " + filler };
    const ctx = await runExtractorReasoning("long-doc", pages);
    assert.equal(pagesForExtraction(ctx, "full").length, 12);
    const narrowed = pagesForExtraction(ctx, undefined).map((p) => p.page);
    assert.deepEqual(pagesForExtraction(ctx, "retrieved").map((p) => p.page), narrowed);
    assert.ok(narrowed.includes(6) && narrowed.includes(7) && narrowed.includes(8), `got ${narrowed}`);
  });

  it("never narrows short documents", async () => {
    resetKnowledgeStoreForTests(await mkdtemp(path.join(os.tmpdir(), "fp-m4-")));
    const pages: DocumentPage[] = [HUD_P2, { page: 3, text: "Nothing about money here at all, only scheduling." }];
    const ctx = await runExtractorReasoning("short-doc", pages);
    assert.equal(pagesForExtraction(ctx, "retrieved").length, 2);
  });
});
