/**
 * Scan orchestrator — multi-agent pipeline:
 * queued → parsing (document_parse via the MCP document server)
 *        → analyzing (Extractor: model-planned ReAct retrieval via document_search + extract + citation check)
 *        → validating (Ranker: model critic + severity + order; quotes frozen) → done | failed
 *
 * Every scan starts its own MCP document server (documentTools.ts) and closes it when the scan ends.
 * Every real step also emits a ScanEvent (see events.ts) for Mission Control.
 *
 * The Ranker starts on the findings that passed the first citation check while the Extractor's
 * re-quote pass is still running; re-quoted findings (which face the same check) are reviewed when
 * they arrive. Nothing unverified ever reaches the Ranker. A cache hit (same bytes, same owner, same
 * analysis configuration) reuses the stored verified result and pages without parsing again.
 *
 * Teammates: extend extraction in persona.ts; do not bypass citation validation.
 */

import {
  ALLOWED_MIME,
  MAX_UPLOAD_BYTES_DEFAULT,
  MCP_TOOL_DOCUMENT_PARSE,
  PROMPT_VERSION,
  redactDocumentPages,
  redactFindingFields,
  type CreateScanResponse,
  type HandoffFinding,
  type ScanAgentId,
  type ScanDetail,
  type ScanEvent,
} from "@fineprint/shared";
import { unreadablePages } from "@fineprint/mcp-document";
import { analysisConfig, analysisKey } from "./analysisKey.js";
import { openDocumentTools } from "./documentTools.js";
import { EventEmitter, TeeSink } from "./events.js";
import { runExtractorAgent } from "./extractor.js";
import { getKnowledgeStore } from "./knowledge.js";
import { resolveProvider, type ProviderClient } from "./provider.js";
import { mergeRankerResults, runRankerAgent, type RankerResult } from "./ranker.js";
import type { DocumentTools } from "./documentTools.js";
import { scheduleRemindersForScan } from "./reminders.js";
import { getStore, sha256, type LocalStore } from "./store.js";

export interface UploadInput {
  ownerId: string;
  filename: string;
  mime: string;
  buffer: Buffer;
}

type Created = Awaited<ReturnType<Orchestrator["create"]>>;

export class Orchestrator {
  private emitters = new Map<string, EventEmitter>();
  private activeAgent = new Map<string, ScanAgentId>();

  constructor(
    private store: LocalStore = getStore(),
    /** Which model client scans use. Default: MODEL_PROVIDER from the environment. Tests inject one. */
    private provider: () => ProviderClient = () => resolveProvider()
  ) {}

  private emitterFor(scanId: string): EventEmitter {
    let e = this.emitters.get(scanId);
    if (!e) {
      e = new EventEmitter(scanId, new TeeSink(this.store.events, this.store.feed));
      this.emitters.set(scanId, e);
    }
    return e;
  }

  private checkUpload(input: UploadInput): void {
    const maxBytes = Number(
      process.env.MAX_UPLOAD_BYTES ?? MAX_UPLOAD_BYTES_DEFAULT
    );
    if (!ALLOWED_MIME.includes(input.mime as (typeof ALLOWED_MIME)[number])) {
      throw new Error("Only application/pdf uploads are allowed");
    }
    if (input.buffer.length === 0) {
      throw new Error("Empty PDF rejected");
    }
    if (input.buffer.length > maxBytes) {
      throw new Error(`PDF exceeds max size of ${maxBytes} bytes`);
    }
  }

  /** Validates and stores the upload and creates the scan row; does not run the pipeline. */
  private async create(input: UploadInput) {
    this.checkUpload(input);
    const provider = this.provider();
    const hash = sha256(input.buffer);
    const key = analysisKey(analysisConfig(provider));
    const cached = await this.store.findCachedScan(hash, key, input.ownerId);
    const doc = await this.store.savePdf(
      input.ownerId,
      input.filename,
      input.mime,
      input.buffer
    );
    const scan = await this.store.createScan({
      document_id: doc.id,
      owner_id: input.ownerId,
      content_sha256: hash,
      model: provider.model,
      analysis_key: key,
    });
    await this.emitterFor(scan.id).emit("intake", "start", `Received ${input.filename}`, {
      filename: input.filename,
      bytes: input.buffer.length,
    });
    return { doc, scan, cached, input };
  }

  private async runCreated(c: Created): Promise<void> {
    const { doc, scan, cached, input } = c;
    const events = this.emitterFor(scan.id);
    try {
      if (cached) {
        // Reuse the cached verified findings on a new scan row. The cached scan's pages are the
        // same bytes' pages, so they are reused too; the PDF is parsed again only if they are gone.
        await this.store.replaceFindings(
          scan.id,
          cached.findings.map(({ id: _id, scan_id: _s, ...rest }) =>
            redactFindingFields(rest)
          )
        );
        let rawPages = cached.pages;
        if (!rawPages?.length) {
          const tools = await openDocumentTools(events);
          try {
            rawPages = (await tools.parse(input.buffer)).pages;
          } finally {
            await tools.close();
          }
        }
        // Redact PII before storage and retrieval (no-op for pages already redacted).
        const { pages, redacted } = redactDocumentPages(rawPages);
        await this.store.setPages(doc.id, pages);
        // New document id: chunk it so document_search works for the cached copy too.
        await getKnowledgeStore().replaceDocumentChunks(doc.id, pages);
        try {
          await scheduleRemindersForScan(
            scan.id,
            cached.findings.map(({ id: _i, scan_id: _s, ...rest }) =>
              redactFindingFields(rest)
            ),
            {
              documentName: input.filename,
              includeRentReminders: false,
              pageText: pages.map((p) => p.text).join("\n"),
            }
          );
        } catch {
          /* reminders are best-effort */
        }
        await this.store.updateScanStatus(scan.id, "done");
        await events.emit(
          "intake",
          "finish",
          `Seen this exact file before: reused ${cached.findings.length} saved findings` +
            (redacted ? ` (${redacted} sensitive value(s) redacted)` : ""),
          {
            filename: input.filename,
            bytes: input.buffer.length,
            cacheHit: true,
            pageCount: pages.length,
            findings: cached.findings.length,
            scanDone: true,
          }
        );
        return;
      }
      await events.emit("intake", "finish", "File accepted: PDF, size OK", {
        filename: input.filename,
        bytes: input.buffer.length,
        cacheHit: false,
      });
      await this.processScan(scan.id);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      await this.store.updateScanStatus(scan.id, "failed", message);
      await events.emit(this.activeAgent.get(scan.id) ?? "intake", "error", message, {
        scanFailed: true,
      });
      throw err;
    } finally {
      this.emitters.delete(scan.id);
      this.activeAgent.delete(scan.id);
    }
  }

  async createAndProcess(input: UploadInput): Promise<CreateScanResponse> {
    const c = await this.create(input);
    await this.runCreated(c);
    const updated = await this.store.getScan(c.scan.id);
    return {
      scan_id: c.scan.id,
      document_id: c.doc.id,
      status: updated?.status ?? "failed",
      cache_hit: Boolean(c.cached),
    };
  }

  /** Like createAndProcess, but returns once the scan exists; the pipeline runs in the background. */
  async startScan(input: UploadInput): Promise<CreateScanResponse> {
    const c = await this.create(input);
    void this.runCreated(c).catch(() => {
      // already recorded on the scan row and as an error event
    });
    return {
      scan_id: c.scan.id,
      document_id: c.doc.id,
      status: "queued",
      cache_hit: Boolean(c.cached),
    };
  }

  async getScanStatus(scanId: string) {
    return (await this.store.getScan(scanId))?.status ?? null;
  }

  async getEvents(scanId: string, afterSeq = 0): Promise<ScanEvent[]> {
    return this.store.events.list(scanId, afterSeq);
  }

  async processScan(scanId: string): Promise<void> {
    const scan = await this.store.getScan(scanId);
    if (!scan) throw new Error(`scan not found: ${scanId}`);
    const events = this.emitterFor(scanId);
    const phase = (agent: ScanAgentId) => this.activeAgent.set(scanId, agent);

    phase("parser");
    await this.store.updateScanStatus(scanId, "parsing");
    await events.emit("parser", "start", `Opening the PDF (${MCP_TOOL_DOCUMENT_PARSE})`);
    const tools = await openDocumentTools(events);
    try {
      await this.runAgents(scanId, scan.document_id, tools, events, phase);
    } finally {
      await tools.close();
    }
  }

  private async runAgents(
    scanId: string,
    documentId: string,
    tools: DocumentTools,
    events: EventEmitter,
    phase: (agent: ScanAgentId) => void
  ): Promise<void> {
    const buffer = await this.store.readPdf(documentId);
    const parsed = await tools.parse(buffer);
    if (parsed.meta.empty) {
      throw new Error("PDF produced no extractable text (empty or encrypted)");
    }
    // Redact PII before storage, retrieval, model prompts, and citation checks.
    const { pages, redacted } = redactDocumentPages(parsed.pages);
    await this.store.setPages(documentId, pages);
    const unreadable = unreadablePages(pages).length;
    const ocr = parsed.meta.ocrPages?.length ?? 0;
    await events.emit(
      "parser",
      "finish",
      `Read ${parsed.meta.pageCount} page${parsed.meta.pageCount === 1 ? "" : "s"}` +
        (ocr ? `, ${ocr} with OCR` : "") +
        (unreadable ? `, ${unreadable} unreadable` : "") +
        (redacted ? `, redacted ${redacted} sensitive value(s)` : "") +
        (tools.transport === "mcp" ? " (through the MCP server)" : ""),
      { pageCount: parsed.meta.pageCount, unreadablePages: unreadable, ocrPages: ocr, redacted, mcp: tools.transport === "mcp" }
    );

    // Agent 1 — Extractor (ReAct retrieval + structured extract + citation check)
    phase("extractor");
    await this.store.updateScanStatus(scanId, "analyzing");
    const provider = this.provider();
    const findingKey = (f: HandoffFinding) => `${f.page}|${f.quote.toLowerCase()}`;
    // Agent 2 starts early: as soon as the first citation check passes, the Ranker reviews those
    // findings while the Extractor re-quotes the ones it refused. Model providers only; the offline
    // mock ranks with rules after extraction as before.
    let early: { keys: Set<string>; result: Promise<RankerResult> } | null = null;
    const handoff = await runExtractorAgent({
      documentId,
      scanId,
      pages,
      provider,
      events,
      tools,
      onVerified: (verified) => {
        if (!provider.client || verified.length === 0) return;
        // Events are written in call order, so this lands before the Ranker's own events.
        void events.emit(
          "ranker",
          "start",
          `Handoff from Extractor: ${verified.length} verified risks (re-quote pass may add more)`,
          { kept: verified.length }
        );
        const result = runRankerAgent(
          { document_id: documentId, scan_id: scanId, prompt_version: PROMPT_VERSION, extractor_model: provider.model, reasoning_trace: [], findings: verified },
          { provider, events }
        );
        result.catch(() => {}); // awaited below; never an unhandled rejection
        early = { keys: new Set(verified.map(findingKey)), result };
      },
    });

    // Agent 2 — Ranker (model critic + rank; quotes frozen)
    phase("ranker");
    await this.store.updateScanStatus(scanId, "validating");
    let ranked: RankerResult;
    const started = early as { keys: Set<string>; result: Promise<RankerResult> } | null;
    if (started) {
      const late = handoff.findings.filter((f) => !started.keys.has(findingKey(f)));
      if (late.length) {
        await events.emit("ranker", "progress", `Reviewing ${late.length} re-quoted finding${late.length === 1 ? "" : "s"} that passed the citation check`, { kept: late.length });
      }
      // The two reviews cover disjoint findings, so the second starts now rather than after the first.
      const parts = await Promise.all([
        started.result,
        ...(late.length ? [runRankerAgent({ ...handoff, findings: late }, { provider, events })] : []),
      ]);
      ranked = mergeRankerResults(handoff, parts);
    } else {
      await events.emit(
        "ranker",
        "start",
        `Handoff from Extractor: ${handoff.findings.length} grounded risks, ` +
          `${handoff.reasoning_trace.length} reasoning steps`,
        { kept: handoff.findings.length }
      );
      ranked = await runRankerAgent(handoff, { provider, events });
    }
    const { findings, handoff: rankedHandoff, severity_raised } = ranked;
    await this.store.replaceFindings(
      scanId,
      findings.map((f) => ({
        ...redactFindingFields(f),
        grounded: true as const,
      }))
    );

    // Schedule local notice reminders. Payment reminders are opt-in from the results.
    const doc = await this.store.getDocument(documentId);
    const pageText = pages.map((p) => p.text).join("\n");
    let reminderCount = 0;
    try {
      const reminders = await scheduleRemindersForScan(scanId, findings, {
        documentName: doc?.original_filename,
        includeRentReminders: false,
        pageText,
      });
      reminderCount =
        reminders.calendar_events.length + reminders.reminder_emails.length;
      if (reminderCount > 0) {
        await events.emit(
          "ranker",
          "progress",
          `Scheduled ${reminders.calendar_events.length} calendar reminder(s) and ${reminders.reminder_emails.length} inbox reminder(s)`,
          {
            calendarReminders: reminders.calendar_events.length,
            emailReminders: reminders.reminder_emails.length,
          }
        );
      }
    } catch (err) {
      // Reminders are best-effort; do not fail the scan.
      console.warn(
        JSON.stringify({
          event: "reminder_schedule_failed",
          scan_id: scanId,
          error: err instanceof Error ? err.message : String(err),
        })
      );
    }

    await this.store.updateScanStatus(scanId, "done");
    await events.emit(
      "ranker",
      "finish",
      `Ranked ${findings.length} risks` +
        (ranked.mode === "model" ? "" : ranked.mode === "rules" ? " with the built-in rules (offline mock)" : " with the built-in rules") +
        (severity_raised ? `, raised severity on ${severity_raised}` : "") +
        (reminderCount ? `, ${reminderCount} reminders set` : "") +
        ", scan complete",
      {
        ranked: findings.length,
        findings: findings.length,
        severityRaised: severity_raised,
        rankerMode: ranked.mode,
        rankerCalls: ranked.calls,
        explanationsRewritten: ranked.explanations_rewritten,
        explanationsFlagged: ranked.explanations_flagged,
        reminders: reminderCount,
        scanDone: true,
      }
    );

    console.info(
      JSON.stringify({
        event: "scan_done",
        scan_id: scanId,
        // scan.model stays the provider model: the content-hash cache keys on it.
        model: `${rankedHandoff.extractor_model}+ranker`,
        finding_count: findings.length,
        page_count: parsed.meta.pageCount,
        reasoning_steps: rankedHandoff.reasoning_trace.length,
        proposed: rankedHandoff.proposed_count,
        dropped: rankedHandoff.dropped_quotes?.length ?? 0,
        agents: ["extractor", "ranker"],
        ranker_mode: ranked.mode,
        ranker_calls: ranked.calls,
        document_tools: tools.transport,
      })
    );
  }

  async getScanDetail(scanId: string): Promise<ScanDetail | null> {
    const scan = await this.store.getScan(scanId);
    if (!scan) return null;
    const document = await this.store.getDocument(scan.document_id);
    if (!document) return null;
    const findings = (await this.store.getFindings(scanId)).map((f) =>
      redactFindingFields(f)
    );
    const stored = await this.store.getPages(scan.document_id);
    const pages = stored ? redactDocumentPages(stored).pages : undefined;
    return { scan, document, findings, pages };
  }
}

export function getOrchestrator(): Orchestrator {
  return new Orchestrator(getStore());
}
