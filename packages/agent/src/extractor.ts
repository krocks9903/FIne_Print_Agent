/**
 * Agent 1 — Extractor
 * Plans and runs searches over the document (ReAct, model-chosen queries through the MCP
 * document_search tool), reads the pages retrieval selected, extracts candidate findings, and does
 * NOT invent quotes. Its output passes the citation validator before it is handed to the Ranker.
 */

import { PROMPT_VERSION, type HandoffFinding, type HandoffPayload } from "@fineprint/shared";
import type { DocumentPage } from "@fineprint/shared";
import type { DocumentTools } from "./documentTools.js";
import { NOOP_EMITTER, type ScanEmitter } from "./events.js";
import { extractRisksWithModel, requoteWithModel } from "./persona.js";
import type { ProviderClient } from "./provider.js";
import {
  pagesForExtraction,
  patternHitsForQuote,
  retrievalNotes,
  runExtractorReasoning,
} from "./reasoning.js";
import { validateCitationsDetailed } from "./validator.js";

/** Drop reasons a re-quote can fix: the clause exists, the model's copy of it was off. */
const REQUOTE_REASONS = new Set(["not in document", "quote starts or ends mid-word", "quote length out of range"]);

export async function runExtractorAgent(input: {
  documentId: string;
  scanId: string;
  pages: DocumentPage[];
  provider: ProviderClient;
  events?: ScanEmitter;
  /** document_search goes through these (the MCP server in a real scan); default in-process. */
  tools?: DocumentTools;
  /**
   * Called once with the findings that passed the first citation check, before the re-quote pass
   * runs. They are final: the re-quote pass only adds findings, it never changes these. The
   * orchestrator uses this to start the Ranker on them while re-quoting continues.
   */
  onVerified?: (findings: HandoffFinding[]) => void;
}): Promise<HandoffPayload> {
  const events = input.events ?? NOOP_EMITTER;
  const { provider } = input;

  await events.emit("extractor", "start", "Searching the document for money-related clauses", {
    provider: provider.name,
    model: provider.model,
  });
  // Each step is emitted live as it runs. Messages carry only queries and page numbers; chunk text
  // stays in event data (not in the public feed).
  const ctx = await runExtractorReasoning(input.documentId, input.pages, {
    provider,
    tools: input.tools,
    events,
  });

  const pages = pagesForExtraction(ctx);
  await events.emit(
    "extractor",
    "progress",
    pages.length < input.pages.length
      ? `Reading ${pages.length} of ${input.pages.length} pages: the ones retrieval matched, plus their neighbors`
      : `Reading all ${input.pages.length} page${input.pages.length === 1 ? "" : "s"}` +
          (input.pages.length < 6 ? " (short document)" : ""),
    { pagesSent: pages.length, pageCount: input.pages.length }
  );
  const extractStart = Date.now();
  const { output, model } = await extractRisksWithModel(provider, pages, events, retrievalNotes(ctx));
  await events.emit(
    "extractor",
    "finish",
    `Proposed ${output.findings.length} risk${output.findings.length === 1 ? "" : "s"}`,
    {
      provider: provider.name,
      model,
      latencyMs: Date.now() - extractStart,
      proposed: output.findings.length,
      pagesSent: pages.length,
      planner: ctx.planner,
      searches: ctx.queries.length,
    }
  );

  // Guardrail on the handoff: only quotes found verbatim in the source reach the Ranker.
  await events.emit(
    "validator",
    "start",
    `Checking ${output.findings.length} quotes against the document`
  );
  const first = validateCitationsDetailed(output.findings, input.pages);
  const kept = [...first.kept];
  let dropped = first.dropped;
  let explanationsReset = first.explanationsReset;
  let pagesRepaired = first.pagesRepaired;
  for (const d of dropped) {
    await events.emit("validator", "progress", `Not in document: "${d.quote}"`, {
      droppedQuote: d,
    });
  }
  const toHandoff = (f: (typeof kept)[number]): HandoffFinding => ({
    ...f,
    grounded: true as const,
    pattern_hits: patternHitsForQuote(f.quote, ctx.hits),
  });
  input.onVerified?.(first.kept.map(toHandoff));

  // One re-quote pass: refused findings go back to the model with their page, and whatever it
  // returns faces the same citation check. Nothing unverified reaches the Ranker either way.
  let requoted = 0;
  const retryAt = first.dropped.flatMap((d, i) => (REQUOTE_REASONS.has(d.reason) ? [i] : []));
  const retry = retryAt.map((i) => first.rejected[i]);
  if (retry.length && provider.client && process.env.FINEPRINT_REQUOTE !== "off") {
    await events.emit("extractor", "progress", `Re-quoting ${retry.length} refused quote${retry.length === 1 ? "" : "s"} from their pages`, {
      provider: provider.name,
      model,
    });
    const { findings: offered } = await requoteWithModel(
      provider,
      retry,
      input.pages,
      events,
      retryAt.map((i) => first.dropped[i].reason)
    );
    const second = validateCitationsDetailed(offered, input.pages);
    const seen = new Set(kept.map((f) => `${f.page}|${f.quote.toLowerCase()}`));
    // Each kept correction clears one refused quote of the same page and risk type from the drop list.
    const cleared: string[] = [];
    for (const f of second.kept) {
      const key = `${f.page}|${f.quote.toLowerCase()}`;
      cleared.push(`${f.page}|${f.risk_type}`);
      if (seen.has(key)) continue;
      seen.add(key);
      kept.push(f);
      requoted++;
    }
    explanationsReset += second.explanationsReset;
    pagesRepaired += second.pagesRepaired;
    dropped = first.dropped.filter((_, i) => {
      const f = first.rejected[i];
      const at = retry.includes(f) ? cleared.indexOf(`${f.page}|${f.risk_type}`) : -1;
      if (at < 0) return true;
      cleared.splice(at, 1);
      return false;
    });
    await events.emit(
      "validator",
      "progress",
      `Re-quote check: kept ${requoted} corrected quote${requoted === 1 ? "" : "s"}, ${second.dropped.length} still not in the document`,
      { kept: requoted, dropped: second.dropped.length }
    );
  }

  await events.emit(
    "validator",
    "finish",
    dropped.length
      ? `Kept ${kept.length}, threw out ${dropped.length} I couldn't find in the document`
      : `Kept all ${kept.length}: every quote found in the document`,
    {
      kept: kept.length,
      dropped: dropped.length,
      droppedQuotes: dropped,
      requoted,
      explanationsReset,
      pagesRepaired,
      // Page numbers only (no text), so the progress screen can say where verified quotes are.
      keptPages: [...new Set(kept.map((f) => f.page))].sort((a, b) => a - b),
    }
  );

  return {
    document_id: input.documentId,
    scan_id: input.scanId,
    prompt_version: PROMPT_VERSION,
    extractor_model: model,
    reasoning_trace: ctx.reasoning_trace,
    proposed_count: output.findings.length,
    dropped_quotes: dropped,
    findings: kept.map(toHandoff),
  };
}
