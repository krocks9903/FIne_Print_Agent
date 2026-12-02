/**
 * Pure helper: compare two analyzed documents. Runs on the server (it needs both documents' page
 * text) and returns only quotes and matched sentences, never whole pages.
 *
 * 1. Verified findings are paired across documents by clause category and wording.
 * 2. Paired clauses are compared on the amounts, rates, day counts and dates in their quotes, then
 *    on wording. Identical clauses are not reported.
 * 3. A finding with no partner is NOT taken as added or removed. The other document's page text is
 *    searched for a matching sentence first:
 *      found      -> "present in both" (with any value differences)
 *      not found  -> "not found in the other document's text": a lead to verify, not proof.
 */
import type { DocumentPage, FindingRecord, RiskType, Severity } from "@fineprint/shared";
import { extractValues, type ExtractedValue } from "./extract";
import { splitSentences } from "./sentences";

export interface CompareInput {
  name: string;
  findings: FindingRecord[];
  pages: DocumentPage[];
  unreadablePages: number[];
}

export type ChangeCategory = "Financial amounts" | "Notice periods" | "Renewal" | "Termination" | "Responsibilities" | "Other terms";
export type ChangeKind = "changed" | "only_base" | "only_other" | "flag_differs";

export interface ChangeSide {
  /** "finding": a verified FinePrint finding; "text": a matching sentence found in the page text. */
  source: "finding" | "text" | "none";
  findingId?: string;
  page?: number;
  text?: string;
  risk_type?: RiskType;
  severity?: Severity;
  values: string[];
}

export interface DiffPart {
  text: string;
  op: "same" | "del" | "ins";
}

export interface Change {
  id: string;
  category: ChangeCategory;
  kind: ChangeKind;
  title: string;
  /** One plain sentence describing the difference. */
  summary: string;
  base: ChangeSide;
  other: ChangeSide;
  /** Word-level difference between the two texts (base -> other), when both exist. */
  diff: DiffPart[] | null;
  significance: number;
}

export interface Comparison {
  base: { name: string; findings: number; unreadablePages: number[] };
  other: { name: string; findings: number; unreadablePages: number[] };
  changes: Change[];
  unchanged: number;
  summary: string[];
}

/**
 * Ignored when pairing clauses: grammar words, and the party and boilerplate words nearly every
 * clause shares ("Tenant shall pay a … fee"), which would otherwise pair unrelated fees.
 */
const STOP = new Set(
  ("the a an and or of to in on for by with at as is are be will shall may must any all this that such its it from upon under " +
    "tenant tenants landlord landlords resident owner lessee lessor customer company party parties pay pays paid agree agrees " +
    "lease agreement contract fee fees charge charges").split(" ")
);
const SEV: Record<Severity, number> = { low: 0, medium: 1, high: 2, critical: 3 };

const LABEL: Record<RiskType, string> = {
  early_termination: "Early termination",
  auto_renewal: "Auto-renewal",
  deposit_forfeiture: "Deposit",
  late_fee: "Late fee",
  notice_window: "Notice window",
  liability_shift: "Responsibilities",
  mandatory_arbitration: "Arbitration",
  fee_trap: "Fee",
  payment_obligation: "Payment",
  other: "Other",
};

function words(s: string): string[] {
  return s
    .toLowerCase()
    .replace(/[‘’]/g, "'")
    .split(/[^a-z0-9$%']+/)
    .filter((w) => w.length > 1 && !STOP.has(w));
}

/** Word overlap ignoring numbers, so "$75" vs "$100" in the same sentence still pairs. */
export function similarity(a: string, b: string): number {
  const wa = new Set(words(a).filter((w) => !/\d/.test(w)));
  const wb = new Set(words(b).filter((w) => !/\d/.test(w)));
  if (!wa.size || !wb.size) return 0;
  let shared = 0;
  for (const w of wa) if (wb.has(w)) shared++;
  return shared / (wa.size + wb.size - shared);
}

function valueTexts(s: string): ExtractedValue[] {
  return extractValues(s);
}

function canon(v: ExtractedValue): string {
  if (v.kind === "money") return `$${v.amount}`;
  if (v.kind === "days") return `${v.days}d${/business|working/i.test(v.text) ? "b" : ""}`;
  return v.text.toLowerCase().replace(/\s+/g, " ");
}

function categoryOf(type: RiskType | undefined, changed: ExtractedValue[]): ChangeCategory {
  if (changed.some((v) => v.kind === "money" || v.kind === "percent")) return "Financial amounts";
  if (changed.some((v) => v.kind === "days" || v.kind === "date")) return type === "auto_renewal" ? "Renewal" : "Notice periods";
  if (type === "auto_renewal") return "Renewal";
  if (type === "early_termination") return "Termination";
  if (type === "notice_window") return "Notice periods";
  if (type === "liability_shift") return "Responsibilities";
  if (type === "late_fee" || type === "fee_trap" || type === "payment_obligation" || type === "deposit_forfeiture") return "Financial amounts";
  return "Other terms";
}

/** Word-level diff (longest common subsequence). Quotes are at most ~300 characters. */
export function wordDiff(a: string, b: string): DiffPart[] {
  const A = a.split(/(\s+)/).filter((t) => t.length);
  const B = b.split(/(\s+)/).filter((t) => t.length);
  const n = A.length;
  const m = B.length;
  const dp: number[][] = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0));
  const eq = (x: string, y: string) => x.toLowerCase() === y.toLowerCase() || (/^\s+$/.test(x) && /^\s+$/.test(y));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) dp[i][j] = eq(A[i], B[j]) ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
  const out: DiffPart[] = [];
  const push = (text: string, op: DiffPart["op"]) => {
    const last = out[out.length - 1];
    if (last && last.op === op) last.text += text;
    else out.push({ text, op });
  };
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (eq(A[i], B[j])) {
      push(B[j], "same");
      i++;
      j++;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) push(A[i++], "del");
    else push(B[j++], "ins");
  }
  while (i < n) push(A[i++], "del");
  while (j < m) push(B[j++], "ins");
  return out;
}

interface SentenceHit {
  page: number;
  text: string;
  score: number;
}

/** Best-matching sentence for `quote` anywhere in the document's readable pages. */
function findInText(quote: string, pages: DocumentPage[], unreadable: Set<number>): SentenceHit | null {
  let best: SentenceHit | null = null;
  for (const p of pages) {
    if (unreadable.has(p.page)) continue;
    for (const s of splitSentences(p.text)) {
      if (s.length < 12) continue;
      const score = similarity(quote, s);
      if (!best || score > best.score) best = { page: p.page, text: s.length > 400 ? s.slice(0, 400) + "…" : s, score };
    }
  }
  return best;
}

/** A sentence this similar is treated as the same clause. Below it, not found. */
const TEXT_MATCH = 0.5;
const PAIR_SAME_TYPE = 0.3;
const PAIR_ANY_TYPE = 0.6;

function side(f: FindingRecord): ChangeSide {
  return { source: "finding", findingId: f.id, page: f.page, text: f.quote, risk_type: f.risk_type, severity: f.severity, values: valueTexts(f.quote).map((v) => v.text) };
}

export function compareDocuments(base: CompareInput, other: CompareInput): Comparison {
  const pairs: Array<{ a: FindingRecord; b: FindingRecord; sim: number }> = [];
  const candidates: Array<{ a: FindingRecord; b: FindingRecord; sim: number }> = [];
  for (const a of base.findings) {
    for (const b of other.findings) {
      const sim = similarity(a.quote, b.quote);
      if ((a.risk_type === b.risk_type && sim >= PAIR_SAME_TYPE) || sim >= PAIR_ANY_TYPE) candidates.push({ a, b, sim });
    }
  }
  candidates.sort((x, y) => y.sim - x.sim);
  const usedA = new Set<string>();
  const usedB = new Set<string>();
  for (const c of candidates) {
    if (usedA.has(c.a.id) || usedB.has(c.b.id)) continue;
    usedA.add(c.a.id);
    usedB.add(c.b.id);
    pairs.push(c);
  }

  const changes: Change[] = [];
  let unchanged = 0;
  let n = 0;
  const id = () => `c${++n}`;

  const valueChange = (aText: string, bText: string) => {
    const va = valueTexts(aText);
    const vb = valueTexts(bText);
    const ca = va.map(canon).sort().join("|");
    const cb = vb.map(canon).sort().join("|");
    const onlyA = va.filter((v) => !vb.some((w) => canon(w) === canon(v)));
    const onlyB = vb.filter((v) => !va.some((w) => canon(w) === canon(v)));
    return { differs: ca !== cb, onlyA, onlyB, va, vb };
  };

  const moneyDelta = (onlyA: ExtractedValue[], onlyB: ExtractedValue[]) => {
    const a = onlyA.find((v) => v.kind === "money")?.amount;
    const b = onlyB.find((v) => v.kind === "money")?.amount;
    return a !== undefined && b !== undefined ? b - a : null;
  };

  for (const { a, b } of pairs) {
    const vc = valueChange(a.quote, b.quote);
    const textSame = a.quote.replace(/\s+/g, " ").trim().toLowerCase() === b.quote.replace(/\s+/g, " ").trim().toLowerCase();
    if (textSame) {
      unchanged++;
      continue;
    }
    const wording = similarity(a.quote, b.quote);
    if (!vc.differs && wording >= 0.9) {
      unchanged++;
      continue;
    }
    const changedVals = [...vc.onlyA, ...vc.onlyB];
    const category = categoryOf(a.risk_type, changedVals);
    const delta = moneyDelta(vc.onlyA, vc.onlyB);
    let summary: string;
    if (vc.differs && vc.onlyA.length && vc.onlyB.length) {
      summary = `${vc.onlyA.map((v) => v.text).join(", ")} in ${base.name} becomes ${vc.onlyB.map((v) => v.text).join(", ")} in ${other.name}.`;
    } else if (vc.differs && vc.onlyB.length) {
      summary = `${other.name} adds ${vc.onlyB.map((v) => v.text).join(", ")}.`;
    } else if (vc.differs) {
      summary = `${other.name} drops ${vc.onlyA.map((v) => v.text).join(", ")}.`;
    } else {
      summary = "Same amounts and periods; the wording differs.";
    }
    changes.push({
      id: id(),
      category,
      kind: "changed",
      title: LABEL[a.risk_type],
      summary,
      base: side(a),
      other: side(b),
      diff: wordDiff(a.quote, b.quote),
      significance: Math.max(SEV[a.severity], SEV[b.severity]) * 10 + (vc.differs ? 20 : 0) + (delta ? Math.min(20, Math.abs(delta) / 100) : 0),
    });
  }

  const unreadA = new Set(base.unreadablePages);
  const unreadB = new Set(other.unreadablePages);
  const unpaired = (list: FindingRecord[], used: Set<string>) => list.filter((f) => !used.has(f.id));

  for (const a of unpaired(base.findings, usedA)) {
    const hit = findInText(a.quote, other.pages, unreadB);
    if (hit && hit.score >= TEXT_MATCH) {
      const vc = valueChange(a.quote, hit.text);
      if (!vc.differs && hit.score >= 0.9) {
        unchanged++;
        continue;
      }
      changes.push({
        id: id(),
        category: categoryOf(a.risk_type, [...vc.onlyA, ...vc.onlyB]),
        kind: "flag_differs",
        title: LABEL[a.risk_type],
        summary: vc.differs
          ? `A similar clause in ${other.name} (page ${hit.page}) has ${vc.vb.map((v) => v.text).join(", ") || "no amounts"} instead of ${vc.va.map((v) => v.text).join(", ")}.`
          : `A similar clause appears in ${other.name} on page ${hit.page}; FinePrint flagged it only in ${base.name}.`,
        base: side(a),
        other: { source: "text", page: hit.page, text: hit.text, values: vc.vb.map((v) => v.text) },
        diff: wordDiff(a.quote, hit.text),
        significance: SEV[a.severity] * 10 + (vc.differs ? 15 : 0),
      });
    } else {
      changes.push({
        id: id(),
        category: categoryOf(a.risk_type, []),
        kind: "only_base",
        title: LABEL[a.risk_type],
        summary:
          `No matching clause was found in the text of ${other.name}. It may have been removed or reworded` +
          (unreadB.size ? `, or it may sit on a page that could not be read` : "") +
          ". Check the document before relying on this.",
        base: side(a),
        other: { source: "none", values: [] },
        diff: null,
        significance: SEV[a.severity] * 10 + 8,
      });
    }
  }

  for (const b of unpaired(other.findings, usedB)) {
    const hit = findInText(b.quote, base.pages, unreadA);
    if (hit && hit.score >= TEXT_MATCH) {
      const vc = valueChange(hit.text, b.quote);
      if (!vc.differs && hit.score >= 0.9) {
        unchanged++;
        continue;
      }
      changes.push({
        id: id(),
        category: categoryOf(b.risk_type, [...vc.onlyA, ...vc.onlyB]),
        kind: "flag_differs",
        title: LABEL[b.risk_type],
        summary: vc.differs
          ? `${base.name} has a similar clause on page ${hit.page} with ${vc.va.map((v) => v.text).join(", ") || "no amounts"}; ${other.name} has ${vc.vb.map((v) => v.text).join(", ")}.`
          : `A similar clause appears in ${base.name} on page ${hit.page}; FinePrint flagged it only in ${other.name}.`,
        base: { source: "text", page: hit.page, text: hit.text, values: vc.va.map((v) => v.text) },
        other: side(b),
        diff: wordDiff(hit.text, b.quote),
        significance: SEV[b.severity] * 10 + (vc.differs ? 15 : 0),
      });
    } else {
      changes.push({
        id: id(),
        category: categoryOf(b.risk_type, []),
        kind: "only_other",
        title: LABEL[b.risk_type],
        summary: `${other.name} has this clause; no matching clause was found in the text of ${base.name}.`,
        base: { source: "none", values: [] },
        other: side(b),
        diff: null,
        significance: SEV[b.severity] * 10 + 10,
      });
    }
  }

  changes.sort((x, y) => y.significance - x.significance);

  return {
    base: { name: base.name, findings: base.findings.length, unreadablePages: base.unreadablePages },
    other: { name: other.name, findings: other.findings.length, unreadablePages: other.unreadablePages },
    changes,
    unchanged,
    summary: summarize(changes, base.name, other.name),
  };
}

/** True when a matching clause was found on both sides, so the two can be shown side by side. */
export function isPaired(c: Change): boolean {
  return c.kind === "changed" || c.kind === "flag_differs";
}

/**
 * The comparison limited to clauses found in both documents: clauses present in only one
 * ("Not found in the new document" / "Only in the new document") are dropped, and the summary
 * is rebuilt from what remains.
 */
export function pairedOnly(cmp: Comparison): Comparison {
  const changes = cmp.changes.filter(isPaired);
  return { ...cmp, changes, summary: summarize(changes, cmp.base.name, cmp.other.name, true) };
}

function summarize(changes: Change[], baseName: string, otherName: string, pairedView = false): string[] {
  const count = (k: ChangeKind) => changes.filter((c) => c.kind === k).length;
  const summary: string[] = [];
  const amountChanges = changes.filter((c) => c.category === "Financial amounts" && (c.kind === "changed" || c.kind === "flag_differs") && /becomes|instead of|adds|drops/.test(c.summary));
  if (amountChanges.length) summary.push(`${amountChanges.length} clause${amountChanges.length === 1 ? "" : "s"} with different amounts or rates.`);
  const periodChanges = changes.filter((c) => (c.category === "Notice periods" || c.category === "Renewal") && /becomes|instead of|adds|drops/.test(c.summary));
  if (periodChanges.length) summary.push(`${periodChanges.length} change${periodChanges.length === 1 ? "" : "s"} to notice periods or renewal terms.`);
  if (count("only_other")) summary.push(`${count("only_other")} clause${count("only_other") === 1 ? "" : "s"} in ${otherName} with no match in ${baseName}'s text.`);
  if (count("only_base")) summary.push(`${count("only_base")} clause${count("only_base") === 1 ? "" : "s"} in ${baseName} not found in ${otherName}'s text (verify before assuming removed).`);
  if (!changes.length) {
    summary.push(
      pairedView
        ? "No differences between the clauses found in both documents."
        : "No meaningful differences between the clauses FinePrint verified in each document."
    );
  } else if (pairedView && !summary.length) {
    summary.push(`${changes.length} clause${changes.length === 1 ? "" : "s"} found in both documents with different wording.`);
  }
  return summary;
}
