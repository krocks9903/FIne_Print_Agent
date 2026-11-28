/**
 * Pure helper: turns the scan's live events into the four stages the progress screen shows.
 * Every stage change comes from a real backend event; nothing here is simulated or estimated.
 *
 *   Reading document       intake + parser events
 *   Identifying key terms  extractor events (search planning, model reads the pages)
 *   Verifying quotations   validator events, and the extractor's re-quote pass that runs inside it
 *   Preparing results      ranker events (explanation review, severity, order)
 */
import type { ScanEvent } from "@fineprint/shared";

export const ANALYSIS_STAGES = [
  { id: "read", label: "Reading document" },
  { id: "identify", label: "Identifying key terms" },
  { id: "verify", label: "Verifying quotations" },
  { id: "prepare", label: "Preparing results" },
] as const;

export type StageId = (typeof ANALYSIS_STAGES)[number]["id"];
export type StageStatus = "pending" | "active" | "done" | "failed";

export interface StageState {
  status: StageStatus;
  /** Epoch ms of the first event in this stage. */
  startedAt?: number;
  /** Epoch ms of the first event of a later stage (or the final event). */
  endedAt?: number;
  /** Plain-language description of the latest event in this stage. */
  detail?: string;
}

export interface ProgressState {
  stages: Record<StageId, StageState>;
  /** Last event sequence number applied (for resuming a stream). */
  seq: number;
  done: boolean;
  failed: boolean;
  error: string | null;
  cacheHit: boolean;
  pageCount: number | null;
  unreadablePages: number;
  /** Set once the citation check has finished: verified quotes are known, explanations may still change. */
  verified: { kept: number; dropped: number; pages: number[] } | null;
  findings: number | null;
}

export function initialProgress(): ProgressState {
  const stages = Object.fromEntries(
    ANALYSIS_STAGES.map((s) => [s.id, { status: "pending" } as StageState])
  ) as Record<StageId, StageState>;
  return {
    stages,
    seq: 0,
    done: false,
    failed: false,
    error: null,
    cacheHit: false,
    pageCount: null,
    unreadablePages: 0,
    verified: null,
    findings: null,
  };
}

const ORDER: StageId[] = ANALYSIS_STAGES.map((s) => s.id);

function stageOf(e: ScanEvent, state: ProgressState): StageId {
  switch (e.agent) {
    case "intake":
    case "parser":
      return "read";
    case "extractor":
      // The re-quote pass runs after the citation check has started; it belongs to verification.
      return state.stages.verify.status !== "pending" ? "verify" : "identify";
    case "validator":
      return "verify";
    case "ranker":
      return "prepare";
  }
}

/** Short, plain description of an event for the stage's detail line. Never shows document text. */
export function describeEvent(e: ScanEvent): string {
  const d = e.data ?? {};
  const m = e.message;
  if (e.agent === "intake" && e.type === "start") return "Received the file";
  if (e.agent === "intake" && d.cacheHit) return "Seen this exact file before: reusing the earlier verified analysis";
  if (e.agent === "intake" && e.type === "finish") return "File accepted";
  if (e.agent === "parser" && e.type === "start") return "Opening the PDF";
  if (e.agent === "parser" && /Connected to|in-process/.test(m)) return "Document tools ready";
  if (e.agent === "parser" && /^Warning/.test(m)) return "Document tools started in fallback mode";
  if (e.agent === "parser" && e.type === "finish" && typeof d.pageCount === "number") {
    const n = d.pageCount;
    const bad = typeof d.unreadablePages === "number" && d.unreadablePages > 0 ? `, ${d.unreadablePages} unreadable` : "";
    return `Read ${n} page${n === 1 ? "" : "s"}${bad}`;
  }
  if (e.agent === "extractor" && e.type === "start") return "Planning searches for money-related clauses";
  if (e.agent === "extractor" && /^Planning round/.test(m)) return m.replace(/^Planning round (\d+): \S+ chose/, "Search round $1: chose");
  if (e.agent === "extractor" && /^Step \d+: document_search/.test(m)) {
    const q = /query="([^"]*)"/.exec(m)?.[1];
    return q ? `Searched for "${q}"` : "Searching the document";
  }
  if (e.agent === "extractor" && typeof d.pagesSent === "number" && typeof d.pageCount === "number") {
    return d.pagesSent < d.pageCount
      ? `Reading the ${d.pagesSent} of ${d.pageCount} pages the searches matched`
      : `Reading all ${d.pageCount} page${d.pageCount === 1 ? "" : "s"}`;
  }
  if (e.agent === "extractor" && typeof d.chunk === "number" && typeof d.chunks === "number") {
    if (typeof d.proposed === "number") return `Section ${d.chunk} of ${d.chunks} read: ${d.proposed} candidate clause${d.proposed === 1 ? "" : "s"}`;
    if (/retrying|split/i.test(m)) return `Section ${d.chunk} of ${d.chunks}: reply unusable, retrying`;
    return `Reading section ${d.chunk} of ${d.chunks}`;
  }
  if (e.agent === "extractor" && e.type === "finish" && typeof d.proposed === "number") {
    return `${d.proposed} candidate clause${d.proposed === 1 ? "" : "s"} found`;
  }
  if (e.agent === "extractor" && /^Re-quot/.test(m)) return "Re-checking quotes that did not match their page";
  if (e.agent === "extractor" && /^Warning/.test(m)) return m.replace(/^Warning: /, "");
  if (e.agent === "validator" && e.type === "start") return "Checking every quote word for word against the page";
  if (e.agent === "validator" && d.droppedQuote) return "Set aside a quote that did not match its page";
  if (e.agent === "validator" && e.type === "finish" && typeof d.kept === "number") {
    const dropped = typeof d.dropped === "number" && d.dropped > 0 ? `; ${d.dropped} set aside` : "";
    return `${d.kept} quote${d.kept === 1 ? "" : "s"} verified${dropped}`;
  }
  if (e.agent === "ranker" && e.type === "start") return "Reviewing explanations against their quotes";
  if (e.agent === "ranker" && /^Asking .* to review (\d+) finding/.test(m)) {
    const n = Number(/review (\d+) finding/.exec(m)![1]);
    const b = typeof d.batches === "number" && d.batches > 1 ? ` in ${d.batches} parallel batches` : "";
    return `Reviewing ${n} explanation${n === 1 ? "" : "s"} against their quotes${b}`;
  }
  if (e.agent === "ranker" && /^Reviewing \d+ re-quoted/.test(m)) return m;
  if (e.agent === "ranker" && /^Ranker review/.test(m)) return "Explanations reviewed; ordering by impact";
  if (e.agent === "ranker" && e.type === "finish") return "Results ready";
  if (e.type === "error") return m;
  return m.replace(/"[^"]*"/g, "…");
}

/** Applies events in order. Events at or below the last applied sequence number are ignored. */
export function reduceProgress(prev: ProgressState, events: ScanEvent[]): ProgressState {
  let state: ProgressState = prev;
  for (const e of [...events].sort((a, b) => a.seq - b.seq)) {
    if (e.seq <= state.seq) continue;
    state = applyEvent(state, e);
  }
  return state;
}

function applyEvent(prev: ProgressState, e: ScanEvent): ProgressState {
  const state: ProgressState = {
    ...prev,
    seq: e.seq,
    stages: { ...prev.stages },
  };
  const d = e.data ?? {};
  const id = stageOf(e, prev);
  const idx = ORDER.indexOf(id);

  // Entering a stage closes every earlier one, except verification: the Ranker starts on verified
  // quotes while the re-quote pass is still checking others, so both can be in progress at once.
  for (let i = 0; i < idx; i++) {
    const s = state.stages[ORDER[i]];
    if (ORDER[i] === "verify" && id === "prepare" && s.status === "active") continue;
    if (s.status === "active" || s.status === "pending") {
      state.stages[ORDER[i]] = { ...s, status: "done", endedAt: s.endedAt ?? e.ts };
    }
  }
  const cur = state.stages[id];
  state.stages[id] = {
    ...cur,
    status: cur.status === "done" ? "done" : "active",
    startedAt: cur.startedAt ?? e.ts,
    detail: describeEvent(e),
  };

  if (typeof d.pageCount === "number" && e.agent === "parser") state.pageCount = d.pageCount;
  if (typeof d.pageCount === "number" && d.cacheHit) state.pageCount = d.pageCount;
  if (typeof d.unreadablePages === "number") state.unreadablePages = d.unreadablePages;
  if (e.agent === "validator" && e.type === "finish" && typeof d.kept === "number") {
    const pages = Array.isArray(d.keptPages) ? (d.keptPages as unknown[]).filter((n): n is number => typeof n === "number") : [];
    state.verified = { kept: d.kept, dropped: typeof d.dropped === "number" ? d.dropped : 0, pages };
    state.stages.verify = { ...state.stages.verify, status: "done", endedAt: e.ts };
  }
  if (d.cacheHit === true) state.cacheHit = true;
  if (typeof d.findings === "number") state.findings = d.findings;

  if (d.scanDone === true) {
    state.done = true;
    for (const s of ORDER) {
      const st = state.stages[s];
      state.stages[s] = { ...st, status: "done", startedAt: st.startedAt ?? e.ts, endedAt: st.endedAt ?? e.ts };
    }
  }
  if (e.type === "error" || d.scanFailed === true) {
    state.failed = true;
    state.error = e.message;
    state.stages[id] = { ...state.stages[id], status: "failed", endedAt: e.ts };
  }
  return state;
}

/** "12s", "1m 05s" */
export function formatElapsed(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 60) return `${s}s`;
  return `${Math.floor(s / 60)}m ${String(s % 60).padStart(2, "0")}s`;
}
