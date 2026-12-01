/**
 * Pure helper: the content of the downloadable PDF report, built from one finished analysis.
 *
 * Sources, and how each is labeled in the report:
 *   - verified findings: quotes checked against the page text; their explanations are AI-generated;
 *   - the document text (server side only): exact sentences selected by fixed wording rules;
 *   - arithmetic on quoted numbers (finances, scenarios, dates), always shown with its working.
 * Nothing here calls a model, and a section with nothing to say is left out rather than shown empty.
 */
import type { FindingRecord, ScanDetail } from "@fineprint/shared";
import { addDays, formatIso, isDueDay, scheduleDeadline, type CalendarAnchors } from "../calendar/schedule";
import { FREQUENCY_LABEL, buildStatement, type FinanceRow } from "../finances";
import { AI_DISCLAIMER, RISK_LABELS, SEVERITY_LABELS, deadlinesFor, formatPageRanges, toViewFindings, type ViewFinding } from "../findings";
import { guidanceFor } from "../guidance";
import { earlyTermination, factsFrom, lateMoveOut, latePayment, missedRenewal, money, returnedPayment, scenarioAvailable } from "../scenarios";
import {
  DOC_KIND_LABEL,
  DocText,
  blankFields,
  cancellation,
  detectKind,
  detectParties,
  detectRoles,
  detectTerm,
  favorableTerms,
  missingReferences,
  paymentSentences,
  responsibilities,
  restrictions,
  variableCharges,
  type DocSentence,
} from "./docText";

export type Tone = "critical" | "high" | "medium" | "low" | "review";

export type Block =
  | { kind: "hero"; label: string; value: string; note: string; side?: { value: string; label: string } }
  | { kind: "stats"; items: Array<{ value: string; label: string; note: string }> }
  | { kind: "heading"; text: string }
  | { kind: "priorities"; items: Array<{ tone: Tone; tag: string; title: string; text: string; cite: string }> }
  | { kind: "table"; columns: Array<{ label: string; width: number; align?: "left" | "right" }>; rows: string[][] }
  | { kind: "total"; work: string; caption: string; value: string }
  | { kind: "lines"; items: Array<{ label: string; value: string; note: string }> }
  | { kind: "timeline"; items: Array<{ when: string; title: string; text: string; cite: string }> }
  | { kind: "columns"; cols: Array<{ title: string; items: Array<{ text: string; cite: string }> }> }
  | { kind: "scenarios"; items: Array<{ title: string; value: string; text: string }> }
  | { kind: "numbered"; items: Array<{ text: string; cite: string }> }
  /** Exact sentences from the document, each with its citation. */
  | { kind: "quoteList"; items: Array<{ text: string; cite: string }> }
  /** The evidence register: verified quotations. */
  | { kind: "evidence"; items: Array<{ title: string; tone: Tone; cite: string; quote: string; note: string }> }
  | { kind: "text"; text: string; small?: boolean };

export interface ReportSection {
  id: "brief" | "finances" | "timeline" | "decisions" | "evidence";
  /** "EXECUTIVE BRIEF"; the renderer adds the number. */
  eyebrow: string;
  title: string;
  intro: string;
  blocks: Block[];
}

export interface ReportModel {
  fileName: string;
  kindLabel: string;
  /** Right side of the running header, e.g. "CONTRACT INTELLIGENCE / RESIDENTIAL LEASE". */
  headerLabel: string;
  subtitle: string;
  footer: string;
  sections: ReportSection[];
  /** PDF document properties. */
  info: { title: string; subject: string; created: Date };
}

export interface BuildOptions {
  /** Pages that could not be read (from the parser). */
  unreadable?: number[];
  now?: number;
}

const squash = (s: string) => s.replace(/\s+/g, " ").trim();
export const cite = (page: number, clause?: string | null) => (clause ? `p.${page} / ${clause}` : `p.${page}`);
const plural = (k: number, word: string) => `${k} ${word}${k === 1 ? "" : "s"}`;
const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** "2027-01-01" -> "Jan 01, 2027" */
export function shortDate(iso: string): string {
  const [y, m, d] = iso.split("-").map(Number);
  return `${MONTHS[m - 1]} ${String(d).padStart(2, "0")}, ${y}`;
}

const PRIORITY_TITLE: Record<string, string> = {
  auto_renewal: "Avoid unintended renewal",
  notice_window: "Meet the notice deadline",
  early_termination: "Understand the cost of leaving early",
  late_fee: "Know the late-payment charges",
  deposit_forfeiture: "Protect your deposit",
  liability_shift: "Check what you must pay to repair or cover",
  mandatory_arbitration: "Know how disputes are resolved",
  fee_trap: "Watch for extra fees",
  payment_obligation: "Confirm the payment schedule",
  other: "Review this clause",
};

const UPFRONT_TIMING = /\b(?:at signing|upon signing|upon execution|before move-in|prior to (?:move-in|occupancy|the start)|due at|move-in|application)\b/i;
/** The moment upfront money is due, as the timeline shows it. */
const WHEN_PHRASES: Array<[RegExp, string]> = [
  [/\b(?:at|upon) signing\b|\bupon execution\b/i, "At signing"],
  [/\bbefore move-in\b|\bprior to (?:move-in|occupancy)\b/i, "Before move-in"],
  [/\b(?:at|upon) move-in\b/i, "At move-in"],
  [/\bapplication\b/i, "With application"],
];
const ORDINALS: Record<string, number> = { first: 1, second: 2, third: 3, fourth: 4, fifth: 5, tenth: 10, fifteenth: 15 };

function dueDayOf(sentences: string[]): number | null {
  for (const s of sentences) {
    const m =
      /\b(?:due|payable)\b[^.]{0,40}?\b(?:on\s+)?the\s+(first|second|third|fourth|fifth|tenth|fifteenth|\d{1,2})(?:st|nd|rd|th)?\s+(?:calendar\s+)?day\b/i.exec(s) ??
      /\b(?:due|payable)\b[^.]{0,40}?\bthe\s+(\d{1,2})(?:st|nd|rd|th)\b/i.exec(s);
    if (m) {
      const n = ORDINALS[m[1].toLowerCase()] ?? Number(m[1]);
      if (isDueDay(n)) return n;
    }
  }
  return null;
}

function ordinal(n: number): string {
  const s = n % 100 >= 11 && n % 100 <= 13 ? "th" : ({ 1: "st", 2: "nd", 3: "rd" } as Record<number, string>)[n % 10] ?? "th";
  return `${n}${s}`;
}

/** First date on or after `from` that falls on `day` of a month. */
function firstDueOnOrAfter(from: string, day: number): string {
  const [y, m, d] = from.split("-").map(Number);
  const t = d <= day ? new Date(Date.UTC(y, m - 1, day)) : new Date(Date.UTC(y, m, day));
  return t.toISOString().slice(0, 10);
}

/** Pseudo-findings for payment sentences the analysis did not flag, so the finance rules can read them. */
function textFindings(sentences: DocSentence[], scanId: string): FindingRecord[] {
  return sentences.map((s, i) => {
    const t = s.text;
    const risk = /\blate\b|past due|overdue|delinquen/i.test(t)
      ? "late_fee"
      : /returned|insufficient funds|\bnsf\b|dishono/i.test(t)
        ? "fee_trap"
        : /\bterminat\w*|\bcancel\w*/i.test(t) && /\bfee\b|\bcharge\b|\bpenalt/i.test(t)
          ? "early_termination"
          : "payment_obligation";
    return { id: `text-${s.page}-${i}`, scan_id: scanId, risk_type: risk, severity: "low", plain_english: "", quote: t, page: s.page, grounded: true } as FindingRecord;
  });
}

export function buildReport(detail: ScanDetail, opts: BuildOptions = {}): ReportModel {
  const now = opts.now ?? Date.now();
  const unreadable = opts.unreadable ?? detail.unreadable_pages ?? [];
  const fileName = detail.document.original_filename;
  const doc = new DocText(detail.pages ?? []);
  const pageCount = detail.page_count ?? (doc.pageCount || null);

  const findings = toViewFindings(detail.findings);
  const findingQuotes = findings.map((f) => f.quote);
  const clauseOf = new Map<string, string | null>(findings.map((f) => [f.id, doc.clauseFor(f.page, f.quote)]));
  const citeFinding = (f: { id: string; page: number }) => cite(f.page, clauseOf.get(f.id));

  // Payment sentences the analysis did not flag, read with the same finance rules as verified quotes.
  const extra = paymentSentences(doc, findingQuotes);
  const extraFindings = toViewFindings(textFindings(extra, detail.scan.id));
  extraFindings.forEach((f, i) => clauseOf.set(f.id, extra[i]?.clause ?? null));
  // Verified findings first: where two sources disagree, the verified one wins.
  const all: ViewFinding[] = [...findings, ...extraFindings];
  const facts = factsFrom(all);
  const statement = buildStatement(all);
  const rows = statement.flatMap((s) => s.rows);
  const citeRow = (r: FinanceRow) => cite(r.page, clauseOf.get(r.findingId));

  const kind = detectKind(doc, fileName);
  const kindLabel = DOC_KIND_LABEL[kind];
  const roles = detectRoles(doc);
  const parties = detectParties(doc);
  const term = detectTerm(doc);

  // ---------------------------------------------------------------- money facts
  const sameItem = (a: FinanceRow, b: FinanceRow) => a.label === b.label && a.amount === b.amount;
  const uniq = (list: FinanceRow[]) => list.filter((r, i) => list.findIndex((x) => sameItem(x, r)) === i);
  const quoted = (r: FinanceRow) => r.basis === "quoted" && r.amount !== null && r.amount > 0;

  const monthly = uniq(rows.filter((r) => r.category === "recurring" && r.frequency === "monthly" && quoted(r)));
  // One item quoted with two different amounts: which one applies is unclear, so nothing is totaled.
  const conflicts = monthly.filter((r) => monthly.some((x) => x !== r && x.label === r.label && x.amount !== r.amount));
  const monthlySum = monthly.length && !conflicts.length ? sum(monthly.map((r) => r.amount!)) : null;
  const upfront = uniq(
    rows.filter((r) => quoted(r) && r.frequency === "one_time" && (r.category === "upfront" || (r.category === "nonrefundable" && UPFRONT_TIMING.test(r.sentence))))
  );
  const deposits = uniq(rows.filter((r) => r.category === "deposit" && quoted(r)));
  const months = term?.months ?? null;
  const scheduled = monthlySum !== null && months ? months * monthlySum + sum(upfront.map((r) => r.amount!)) : null;
  const scheduledWork = scheduled !== null ? `${months} × ${money(monthlySum!)}${upfront.map((r) => ` + ${r.amountText}`).join("")}` : "";
  const cashFirst = monthlySum !== null && (upfront.length || deposits.length) ? sum(upfront.map((r) => r.amount!)) + sum(deposits.map((r) => r.amount!)) + monthlySum : null;

  const conditional = rows.filter((r) => r.category === "conditional");
  // "Deposit: amount not stated" is noise when the deposit's amount is quoted in another clause.
  const known = rows.filter((r) => r.amount !== null && r.category !== "unknown");
  const unknownRows = rows.filter((r) => r.category === "unknown" && !(r.amount === null && known.some((k) => k.label.toLowerCase().includes(r.label.toLowerCase()))));
  const variable = variableCharges(doc, roles);
  const missing = missingReferences(doc);
  const blanks = blankFields(doc);
  const hi = findings.filter((f) => f.severity === "critical" || f.severity === "high").length;

  // Different amounts quoted for the same deposit or rent.
  const amountConflicts: string[] = [];
  for (const label of new Set(rows.filter((r) => /rent|deposit/i.test(r.label) && quoted(r)).map((r) => r.label))) {
    const same = uniq(rows.filter((r) => r.label === label && quoted(r)));
    const amounts = [...new Set(same.map((r) => r.amount))];
    if (amounts.length > 1) {
      amountConflicts.push(
        `Different amounts are quoted for ${label.toLowerCase()}: ${same.map((r) => `${r.amountText} (${citeRow(r)})`).join(" and ")}. Confirm which applies, or whether they cover different periods.`
      );
    }
  }

  const sections: ReportSection[] = [];

  // ---------------------------------------------------------------- 01 executive brief
  {
    const blocks: Block[] = [];
    const termSide = term?.months
      ? { value: plural(term.months, "month"), label: term.start && term.end ? `${shortDate(term.start).replace(/ 0(\d),/, " $1,")} – ${shortDate(term.end).replace(/ 0(\d),/, " $1,")}` : "Term length stated in the agreement" }
      : undefined;
    const excluded = [
      deposits.length ? "refundable deposits" : null,
      variable.length ? "usage-based charges" : null,
      conditional.length ? "conditional charges" : null,
      unknownRows.length ? "amounts the document does not state" : null,
    ].filter(Boolean) as string[];
    const excludes = excluded.length ? ` Excludes ${excluded.join(", ").replace(/, ([^,]*)$/, " and $1")}.` : "";
    if (scheduled !== null) {
      blocks.push({ kind: "hero", label: "SCHEDULED FIXED-TERM COST", value: money(scheduled), note: `Calculated: ${scheduledWork}.${excludes}`, side: termSide });
    } else if (monthlySum !== null) {
      blocks.push({
        kind: "hero",
        label: "MONTHLY FIXED PAYMENTS",
        value: money(monthlySum),
        note: `${monthly.length > 1 ? `Calculated: ${monthly.map((r) => r.amountText).join(" + ")}. ` : ""}${months ? "" : "No term length was found, so a total for the full term is not calculated."}${excludes}`.trim(),
        side: termSide,
      });
    } else {
      blocks.push({
        kind: "hero",
        label: "VERIFIED FINDINGS",
        value: String(findings.length),
        note: findings.length
          ? `${plural(hi, "finding")} rated high or critical. No fixed payment schedule could be calculated from the quoted amounts.`
          : "FinePrint could not verify any clause that costs money. That is not a guarantee that none exists.",
        side: pageCount ? { value: plural(pageCount, "page"), label: unreadable.length ? `${unreadable.length} could not be read` : "Read and checked" } : undefined,
      });
    }

    const stats: Array<{ value: string; label: string; note: string }> = [];
    if (scheduled !== null && monthlySum !== null) {
      const cites = monthly.map(citeRow).filter((c, i, a) => a.indexOf(c) === i).join(", ");
      stats.push({ value: money(monthlySum), label: "Monthly fixed payment", note: monthly.length > 1 ? `Calculated: ${monthly.map((r) => r.amountText).join(" + ")} · ${cites}` : `Source ${cites}` });
    }
    if (cashFirst !== null) {
      // Fees and deposit due upfront, plus the first monthly payment. The deposit is refundable.
      const cites = [...upfront, ...deposits, ...monthly].map(citeRow).filter((c, i, a) => a.indexOf(c) === i).join(", ");
      stats.push({ value: money(cashFirst), label: "Cash through first due date", note: `Calculated: ${[...upfront, ...deposits].map((r) => r.amountText).join(" + ")} + ${money(monthlySum!)} · ${cites}` });
    }
    const biggest = [...conditional].filter((r) => r.amount !== null).sort((a, b) => (b.amount ?? 0) - (a.amount ?? 0))[0];
    if (biggest) stats.push({ value: biggest.amountText, label: `${biggest.label} (if triggered)`, note: biggest.basis === "calculated" ? `Calculated · ${citeRow(biggest)}` : `Source ${citeRow(biggest)}` });
    if (stats.length < 3 && deposits[0] && cashFirst === null) stats.push({ value: deposits[0].amountText, label: "Refundable deposit", note: `Source ${citeRow(deposits[0])}` });
    const notice = findings.find((f) => (f.risk_type === "auto_renewal" || f.risk_type === "notice_window") && f.values.some((v) => v.kind === "days"));
    if (stats.length < 3 && notice) {
      stats.push({ value: notice.values.find((v) => v.kind === "days")!.text, label: notice.risk_type === "auto_renewal" ? "Notice to stop renewal" : "Notice period", note: `Source ${citeFinding(notice)}` });
    }
    if (stats.length) blocks.push({ kind: "stats", items: stats.slice(0, 3) });

    // Three priorities, serious findings first; a missing-documents item takes the last place.
    const slots = missing.length ? 2 : 3;
    const serious = findings.filter((f) => f.severity === "critical" || f.severity === "high");
    const top = [...serious, ...findings.filter((f) => !serious.includes(f))].slice(0, slots);
    const priorities: Extract<Block, { kind: "priorities" }>["items"] = top.map((f) => ({
      tone: f.severity,
      tag: SEVERITY_LABELS[f.severity].toUpperCase(),
      title: PRIORITY_TITLE[f.risk_type] ?? RISK_LABELS[f.risk_type],
      text: f.plain_english,
      cite: citeFinding(f),
    }));
    if (missing.length) {
      priorities.push({
        tone: "review",
        tag: "REVIEW",
        title: "Request missing documents",
        text: `${missing.map((m) => m.name).join(" and ")} ${missing.length === 1 ? "is" : "are"} referenced but not included in the uploaded document.`,
        cite: missing.map((m) => cite(m.source.page, m.source.clause)).join(", "),
      });
    }
    if (priorities.length) {
      blocks.push({ kind: "heading", text: "PRIORITIES BEFORE SIGNING" });
      blocks.push({ kind: "priorities", items: priorities });
    }

    const textCount = extra.length;
    blocks.push({ kind: "heading", text: "EVIDENCE STATUS" });
    blocks.push({
      kind: "text",
      text:
        `Figures come from ${plural(findings.length, "quotation")} verified against the document` +
        (textCount ? ` and ${plural(textCount, "payment sentence")} read from its text` : "") +
        (findings.length ? "; explanations are AI-generated, and the exact wording is in {{evidence}}." : ".") +
        (unknownRows.length || variable.length ? " Unknown charges remain unresolved." : "") +
        (unreadable.length ? ` Page${unreadable.length === 1 ? "" : "s"} ${formatPageRanges(unreadable)} could not be read and ${unreadable.length === 1 ? "was" : "were"} not checked.` : "") +
        " This report does not assess legal enforceability.",
    });
    sections.push({
      id: "brief",
      eyebrow: "EXECUTIVE BRIEF",
      title: "Know what you are agreeing to.",
      intro: parties ? [kindLabel, ...parties.names].join(" / ") : `${kindLabel} / ${fileName}`,
      blocks,
    });
  }

  // ---------------------------------------------------------------- 02 financial exposure
  {
    const blocks: Block[] = [];
    const fixed = uniq(rows.filter((r) => r.category === "recurring" || r.category === "upfront" || r.category === "nonrefundable"));
    if (fixed.length) {
      blocks.push({ kind: "heading", text: "RECURRING AND ONE-TIME PAYMENTS" });
      blocks.push({
        kind: "table",
        columns: [
          { label: "Item", width: 0.4 },
          { label: "Frequency", width: 0.2 },
          { label: "Amount", width: 0.2 },
          { label: "Source", width: 0.2, align: "right" },
        ],
        rows: fixed.map((r) => [r.basis === "calculated" ? `${r.label} (calculated: ${r.work})` : r.label, FREQUENCY_LABEL[r.frequency], r.amountText, citeRow(r)]),
      });
      if (scheduled !== null) blocks.push({ kind: "total", work: scheduledWork, caption: "Scheduled cost over the term, not a maximum liability", value: money(scheduled) });
      else if (monthlySum !== null && monthly.length > 1) blocks.push({ kind: "total", work: monthly.map((r) => r.amountText).join(" + "), caption: "Fixed payments per month (calculated)", value: money(monthlySum) });
      if (conflicts.length) blocks.push({ kind: "text", small: true, text: "Not totaled: the same item is quoted with different amounts. See Missing information and inconsistencies." });
      else if (monthlySum !== null && !months) blocks.push({ kind: "text", small: true, text: "No term length was found in the document, so the cost over the full term is not calculated." });
    }

    // Everything that is not a fixed scheduled payment, each line saying what kind of money it is.
    const other = [
      ...uniq(rows.filter((r) => r.category === "deposit")).map((r) => ({ label: r.label, value: r.amountText, note: `Refundable deposit: returned subject to the conditions quoted, so not counted as an expense. ${citeRow(r)}` })),
      ...uniq(conditional).map((r) => ({
        label: r.label,
        value: r.amountText,
        note: `Conditional (${FREQUENCY_LABEL[r.frequency].toLowerCase()}): owed only if its trigger happens.${r.basis === "calculated" ? ` Calculated: ${r.work}.` : ""} ${citeRow(r)}`,
      })),
      ...uniq(rows.filter((r) => r.category === "interest")).map((r) => ({ label: r.label, value: r.amountText, note: `Interest rate applied to amounts owed. ${citeRow(r)}` })),
      ...unknownRows.map((r) => ({ label: r.label, value: r.amount === null ? "Unknown" : r.amountText, note: `${r.amount === null ? "Unknown: the clause does not state an amount." : "Unknown timing: when this is owed is not stated."} ${citeRow(r)}` })),
      ...variable.map((s) => ({ label: "Usage-based charges", value: "Unknown", note: `Unknown: depends on usage. “${s.text}” ${cite(s.page, s.clause)}` })),
    ];
    if (other.length) {
      blocks.push({ kind: "heading", text: "OTHER CASH AND POSSIBLE CHARGES" });
      blocks.push({ kind: "lines", items: other });
    }
    if (blocks.length) {
      sections.push({
        id: "finances",
        eyebrow: "FINANCIAL EXPOSURE",
        title: "Every dollar, accounted for.",
        intro: "Quoted amounts appear word for word in the document; calculated amounts show their arithmetic. Deposits, conditional charges and unknown amounts are kept apart and never added together.",
        blocks,
      });
    }
  }

  // ---------------------------------------------------------------- 03 time and obligations
  {
    const blocks: Block[] = [];
    const dueDay = dueDayOf([...monthly.map((r) => r.sentence), facts.monthlyRent?.source.quote ?? ""]);
    const anchors: CalendarAnchors = { termEnd: term?.end, dueDay: dueDay ?? undefined };
    // Recurring deadlines are placed from the start of the term when it has not begun yet.
    const startMs = term?.start ? Date.parse(`${term.start}T12:00:00Z`) : NaN;
    const from = Number.isFinite(startMs) && startMs > now ? startMs : now;
    const dated: Array<{ date: string; item: Extract<Block, { kind: "timeline" }>["items"][number] }> = [];
    const undated: Extract<Block, { kind: "timeline" }>["items"] = [];
    const first: Extract<Block, { kind: "timeline" }>["items"] = [];

    const timing = [...upfront, ...deposits].find((r) => UPFRONT_TIMING.test(r.sentence));
    if (timing) {
      const parts = [...upfront, ...deposits];
      first.push({
        when: WHEN_PHRASES.find(([re]) => re.test(timing.sentence))?.[1] ?? "Upfront",
        title: parts.map((r, i) => (i ? r.label.toLowerCase() : r.label)).join(" and "),
        text: `Set aside ${money(sum(parts.map((r) => r.amount!)))}${parts.length > 1 ? ` (calculated: ${parts.map((r) => r.amountText).join(" + ")})` : ""}.${term?.start ? "" : " The signing date is not stated."}`,
        cite: parts.map(citeRow).filter((c, i, a) => a.indexOf(c) === i).join(", "),
      });
    }
    if (term?.start) {
      if (dueDay && monthlySum !== null) {
        const d = firstDueOnOrAfter(term.start, dueDay);
        dated.push({ date: d, item: { when: shortDate(d), title: "First monthly payment", text: `Pay ${money(monthlySum)}; repeats on the ${ordinal(dueDay)} of each month.`, cite: monthly.map(citeRow).filter((c, i, a) => a.indexOf(c) === i).join(", ") } });
      } else {
        dated.push({ date: term.start, item: { when: shortDate(term.start), title: "Term begins", text: "Start date written in the agreement.", cite: cite(term.source.page, term.source.clause) } });
      }
    }
    // "More than five days past due": with the term start and due day quoted, the first date a late fee can apply.
    const lf = facts.lateFee;
    let lateDated = false;
    if (term?.start && dueDay && lf?.graceDays !== undefined && (lf.flat || lf.rate || lf.percentOfRent !== undefined)) {
      const firstDue = firstDueOnOrAfter(term.start, dueDay);
      const lastFree = addDays(firstDue, lf.graceDays);
      const firstFee = addDays(lastFree, 1);
      const charge = lf.flat ? `${money(lf.flat)} late fee` : lf.rate ? `late charge of ${money(lf.rate.amount)} per ${lf.rate.per}` : `late fee of ${lf.percentOfRent}% of rent`;
      dated.push({
        date: firstFee,
        item: {
          when: shortDate(firstFee),
          title: "First possible late fee",
          text: `If the payment due ${shortDate(firstDue)} is still unpaid after ${shortDate(lastFree)}, the ${charge} may apply. Calculated from the ${lf.graceDays}-day grace period in the clause.`,
          cite: cite(lf.source.page, clauseOf.get(lf.source.findingId)),
        },
      });
      lateDated = true;
    }
    for (const d of deadlinesFor(findings)) {
      if (lateDated && d.risk_type === "late_fee") continue;
      const s = scheduleDeadline(d, anchors, from);
      const f = findings.find((x) => x.id === d.findingId);
      const c = f ? citeFinding(f) : cite(d.page);
      if (s.date) {
        const unit = d.when.kind === "days" ? (d.when.business ? " Business days skip weekends; holidays are not known." : /calendar/i.test(f?.sentence ?? "") ? "" : " The clause does not say calendar or business days; calendar days are counted.") : "";
        dated.push({ date: s.date, item: { when: shortDate(s.date), title: d.action, text: `${s.basis ?? "Date written in the clause"}${s.repeat ? "; repeats monthly" : ""}.${unit}`, cite: c } });
      } else {
        undated.push({ when: "Date needed", title: d.action, text: s.needs === "termEnd" ? "Needs the date the term ends, which the document does not state." : s.needs === "dueDay" ? "Needs the day payments are due, which the document does not state." : "The clause gives no date FinePrint could place.", cite: c });
      }
    }
    if (term?.end) dated.push({ date: term.end, item: { when: shortDate(term.end), title: "Fixed term ends", text: "End date written in the agreement.", cite: cite(term.source.page, term.source.clause) } });
    dated.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
    const timeline = [...first, ...dated.map((d) => d.item), ...undated];
    if (timeline.length) {
      blocks.push({ kind: "heading", text: "DATES TO REMEMBER" });
      blocks.push({ kind: "timeline", items: timeline });
    }
    if (roles) {
      const r = responsibilities(doc, roles);
      if (r.you.length || r.other.length) {
        blocks.push({ kind: "heading", text: "RESPONSIBILITIES" });
        blocks.push({
          kind: "columns",
          cols: [
            { title: roles.you, items: r.you.map((s) => ({ text: s.text, cite: cite(s.page, s.clause) })) },
            { title: roles.other, items: r.other.map((s) => ({ text: s.text, cite: cite(s.page, s.clause) })) },
          ].filter((c) => c.items.length),
        });
      }
    }
    if (blocks.length) {
      sections.push({
        id: "timeline",
        eyebrow: "TIME & OBLIGATIONS",
        title: "Your contract timeline.",
        intro: "Dates come from the document or are calculated from its terms; responsibilities are quoted exactly. Confirm dates before creating reminders.",
        blocks,
      });
    }
  }

  // ---------------------------------------------------------------- 04 decision support
  {
    const blocks: Block[] = [];
    const scenarios: Extract<Block, { kind: "scenarios" }>["items"] = [];
    // The working is shown when it adds something ("2 × $1,850"), not when it is the value itself.
    const describe = (r: { explanation: string; headline: { work?: string; text: string } | null }) =>
      `${r.explanation}${r.headline?.work && r.headline.work !== r.headline.text ? ` Calculated: ${r.headline.work}.` : ""}`;
    if (scenarioAvailable(facts, "late")) {
      const grace = facts.lateFee?.graceDays;
      const days = (grace ?? 0) + 1;
      const r = latePayment(facts, { daysLate: days });
      if (r.headline?.amount) scenarios.push({ title: grace !== undefined ? `Payment ${days} days late, just past the grace period` : `Payment ${plural(days, "day")} late`, value: r.headline.text, text: describe(r) });
    }
    if (scenarioAvailable(facts, "termination")) {
      const r = earlyTermination(facts, { monthsRemaining: 0 });
      if (r.headline) scenarios.push({ title: "Leaving before the term ends", value: `${r.headline.text}${facts.termination?.remainingRent === "unstated" ? "+" : ""}`, text: `${describe(r)}${r.limitations[0] ? ` ${r.limitations[0]}` : ""}` });
    }
    if (scenarioAvailable(facts, "returned")) {
      const r = returnedPayment(facts, { count: 1 });
      if (r.headline) scenarios.push({ title: "One returned payment", value: r.headline.text, text: describe(r) });
    }
    if (scenarioAvailable(facts, "renewal") && term?.end) {
      const r = missedRenewal(facts, { termEnd: term.end });
      if (r.headline) scenarios.push({ title: "Missing the renewal notice deadline", value: r.headline.text, text: describe(r) });
    }
    if (scenarioAvailable(facts, "moveout")) {
      const r = lateMoveOut(facts, { late: 1 });
      const unit = facts.lateMoveOut?.rate?.per;
      if (r.headline?.amount) scenarios.push({ title: unit ? `Moving out one ${unit} late` : "Moving out late", value: r.headline.text, text: describe(r) });
    }
    if (scenarios.length) {
      blocks.push({ kind: "heading", text: "WHAT-IF SCENARIOS" });
      blocks.push({ kind: "scenarios", items: scenarios });
      blocks.push({ kind: "text", small: true, text: "Scenarios are conditional illustrations worked out with fixed arithmetic from quoted terms. They are not predictions or legal conclusions." });
    }

    const used = new Set<string>();
    const fresh = (list: DocSentence[]) => list.filter((s) => (used.has(s.text) ? false : (used.add(s.text), true)));
    const quoteItems = (list: DocSentence[]) => list.map((s) => ({ text: s.text, cite: cite(s.page, s.clause) }));
    const favorable = fresh(favorableTerms(doc, roles));
    if (favorable.length) {
      blocks.push({ kind: "heading", text: "TERMS THAT MAY WORK IN YOUR FAVOR" });
      blocks.push({ kind: "quoteList", items: quoteItems(favorable) });
    }
    const limits = fresh(restrictions(doc, roles));
    const cancel = fresh(cancellation(doc, findingQuotes));
    if (limits.length) {
      blocks.push({ kind: "heading", text: "RESTRICTIONS" });
      blocks.push({ kind: "quoteList", items: quoteItems(limits) });
    }
    if (cancel.length) {
      blocks.push({ kind: "heading", text: "CANCELLATION AND NOTICE REQUIREMENTS" });
      blocks.push({ kind: "quoteList", items: quoteItems(cancel) });
    }

    const gaps: Array<{ text: string; cite: string }> = [
      ...missing.map((m) => ({ text: `${m.name} is referenced but not included in the uploaded document: “${m.source.text}”`, cite: cite(m.source.page, m.source.clause) })),
      ...blanks.map((s) => ({ text: `Left blank or undecided in the document: “${s.text}”`, cite: cite(s.page, s.clause) })),
      ...amountConflicts.map((t) => ({ text: t, cite: "" })),
      ...(unreadable.length ? [{ text: `Page${unreadable.length === 1 ? "" : "s"} ${formatPageRanges(unreadable)} could not be read, so terms there were not checked.`, cite: "" }] : []),
    ];
    if (gaps.length) {
      blocks.push({ kind: "heading", text: "MISSING INFORMATION AND INCONSISTENCIES" });
      blocks.push({ kind: "numbered", items: gaps });
    }

    const questions: Array<{ text: string; cite: string }> = [];
    const asked = new Set<string>();
    const ask = (text: string, c: string) => {
      if (!asked.has(text) && questions.length < 5) {
        asked.add(text);
        questions.push({ text, cite: c });
      }
    };
    for (const m of missing) ask(`Can you provide ${m.name}? The agreement refers to it, but it is not included.`, cite(m.source.page, m.source.clause));
    for (const f of findings.slice(0, 5)) for (const q of guidanceFor(f, all, facts).questions.slice(0, 2)) ask(q, citeFinding(f));
    for (const s of variable) ask("What do the usage-based charges typically cost each month?", cite(s.page, s.clause));
    if (questions.length) {
      blocks.push({ kind: "heading", text: "QUESTIONS BEFORE SIGNING" });
      blocks.push({ kind: "numbered", items: questions });
    }

    const actions: Array<{ text: string; cite: string }> = [];
    const done = new Set<string>();
    const act = (text: string, c: string) => {
      if (!done.has(text) && actions.length < 4) {
        done.add(text);
        actions.push({ text, cite: c });
      }
    };
    if (missing.length) act(`Get ${missing.map((m) => m.name).join(" and ")} before signing.`, missing.map((m) => cite(m.source.page, m.source.clause)).join(", "));
    for (const f of findings.slice(0, 5)) for (const s of guidanceFor(f, all, facts).next.slice(0, 1)) act(s, citeFinding(f));
    if (actions.length) {
      blocks.push({ kind: "heading", text: "RECOMMENDED ACTIONS" });
      blocks.push({ kind: "numbered", items: actions });
    }
    if (blocks.length) {
      sections.push({ id: "decisions", eyebrow: "DECISION SUPPORT", title: "Before you sign.", intro: "Scenarios, terms in your favor, limits, open questions and the information still missing.", blocks });
    }
  }

  // ---------------------------------------------------------------- 05 evidence register
  {
    const blocks: Block[] = [];
    if (findings.length) {
      blocks.push({
        kind: "evidence",
        items: findings.map((f) => ({
          title: RISK_LABELS[f.risk_type],
          tone: f.severity,
          cite: citeFinding(f),
          quote: squash(f.quote),
          note: f.plain_english ? `AI-generated explanation: ${f.plain_english}` : "",
        })),
      });
    }
    blocks.push({ kind: "heading", text: "SCOPE, LIMITATIONS AND AI DISCLAIMER" });
    blocks.push({
      kind: "text",
      small: true,
      text:
        `${fileName}${pageCount ? `, ${plural(pageCount, "page")}` : ""}${unreadable.length ? ` (page${unreadable.length === 1 ? "" : "s"} ${formatPageRanges(unreadable)} could not be read)` : ""}; ` +
        `analyzed ${formatIso(new Date(detail.scan.created_at).toISOString().slice(0, 10))} with ${detail.scan.model}, prompt version ${detail.scan.prompt_version}. ` +
        "Quotations were matched word for word against their pages; explanations were written and reviewed by language models; calculations are plain arithmetic. " +
        "Sentences quoted in the timeline and decision-support sections were selected from the document text by fixed wording rules. " +
        "FinePrint can miss terms, and no legal or regulatory review was performed.",
    });
    blocks.push({ kind: "text", text: AI_DISCLAIMER });
    sections.push({
      id: "evidence",
      eyebrow: findings.length ? "EVIDENCE REGISTER" : "ABOUT THIS ANALYSIS",
      title: findings.length ? "Trace every important claim." : "What this report covers.",
      intro: findings.length ? "Exact quotations from the analyzed document; page and clause numbers refer to that file." : "How the analysis was done and where its limits are.",
      blocks,
    });
  }

  // Number the sections and resolve cross-references.
  const evidenceNo = String(sections.findIndex((s) => s.id === "evidence") + 1).padStart(2, "0");
  for (const s of sections) {
    for (const b of s.blocks) if (b.kind === "text") b.text = b.text.replace("{{evidence}}", `section ${evidenceNo}`);
  }

  return {
    fileName,
    kindLabel,
    headerLabel: `CONTRACT INTELLIGENCE / ${kindLabel.toUpperCase()}`,
    subtitle: sections[0].intro,
    footer: "AI-assisted analysis  |  Not legal advice",
    sections,
    info: { title: `FinePrint report: ${fileName}`, subject: `${kindLabel} analysis`, created: new Date(now) },
  };
}
