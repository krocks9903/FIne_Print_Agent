/**
 * Pure helper: the Finances statement. Every dollar amount and rate in a verified quote is placed
 * in one category from the words around it. Rules:
 * - an amount is listed once, with the quote it came from;
 * - deposits are refundable money held, never counted as an expense;
 * - conditional charges (late fees, penalties) are never added together or to anything else;
 * - a total appears only when every amount in the category is quoted, shares one schedule, and no
 *   two amounts are equal (equal amounts may be the same payment quoted twice).
 */
import { extractValues } from "./extract";
import { RISK_LABELS, type ViewFinding } from "./findings";
import { factsFrom, installmentsIn, isMoveOutCharge, isRentInstallment, money } from "./scenarios";
import { splitSentences } from "./sentences";

export type FinanceCategory =
  | "recurring"
  | "upfront"
  | "deposit"
  | "nonrefundable"
  | "conditional"
  | "interest"
  | "unknown";

export type Frequency = "monthly" | "annual" | "weekly" | "hourly" | "daily" | "per_occurrence" | "on_event" | "one_time" | "rate" | "not_stated";

export interface FinanceRow {
  key: string;
  category: FinanceCategory;
  /** Short description, e.g. "Monthly rent" or "Late fee". */
  label: string;
  /** "$1,850", "18%/yr" or "Not stated". */
  amountText: string;
  amount: number | null;
  frequency: Frequency;
  basis: "quoted" | "calculated" | "not_stated";
  /** How a calculated amount was worked out, e.g. "2 × $1,850 (monthly rent, page 1)". */
  work?: string;
  findingId: string;
  page: number;
  /** The sentence the amount was read from (part of a verified quote). */
  sentence: string;
  quote: string;
}

export interface FinanceSection {
  category: FinanceCategory;
  title: string;
  note: string;
  rows: FinanceRow[];
  total: { text: string; amount: number; work: string; basis: "quoted" | "calculated" } | null;
  /** Why no total is shown, when there are rows. */
  noTotal: string | null;
}

export const CATEGORY_INFO: Record<FinanceCategory, { title: string; note: string }> = {
  recurring: { title: "Recurring payments", note: "Amounts owed on a schedule." },
  upfront: { title: "Upfront payments", note: "Owed once, at or before the start." },
  deposit: { title: "Refundable deposits", note: "Held and returned subject to the conditions quoted. Not an expense." },
  nonrefundable: { title: "Non-refundable fees", note: "Paid and not returned." },
  conditional: { title: "Conditional penalties", note: "Owed only if the triggering event happens. Never added together." },
  interest: { title: "Interest rates", note: "Rates applied to amounts owed." },
  unknown: { title: "Unknown financial obligations", note: "Clauses that can cost money where the amount or schedule is not stated." },
};

const ORDER: FinanceCategory[] = ["recurring", "upfront", "deposit", "nonrefundable", "conditional", "interest", "unknown"];

const CONDITION_RE =
  /\b(?:late|past due|overdue|returned|dishono|not hono|insufficient funds|nsf|penalt|fine[sd]?\b|terminat|liquidated|damage|violation|lost|lockout|towing|if\b|unless|in the event|each time|per occurrence|for every|breach|default|cleaning|repair)/i;
const FREQ: Array<[RegExp, Frequency]> = [
  [/\b(?:per|a|each|every)\s+month\b|\bmonthly\b|\/\s*mo\b/i, "monthly"],
  [/\b(?:per|a|each|every)\s+(?:year|annum)\b|\bannual(?:ly)?\b|\byearly\b/i, "annual"],
  [/\b(?:per|a|each|every)\s+week\b|\bweekly\b/i, "weekly"],
  [/\b(?:per|an|each|every)\s+hour\b|\bhourly\b/i, "hourly"],
  [/\b(?:per|a|each|every)\s+day\b|\bdaily\b/i, "daily"],
];
/** "If ...", "Unless ...": a condition that opens the sentence governs every amount in it. */
const OPENS_WITH_CONDITION = /^\s*(?:if|unless|in the event|should|upon)\b/i;
const UPFRONT_RE = /\b(?:before move-in|move-in|at signing|upon signing|upon execution|prior to (?:move|occupancy|the start)|application fee|due at|one-time|upfront|initial)\b/i;
/** "a $50.00 deduction from the security deposit": a charge taken out of the deposit, not the deposit. */
const DEDUCTION_RE = /\bdeduct(?:ion|ed|s)?\s+(?:from|against|out of)\b/i;
/**
 * Charges that apply only if the resident has or chooses something: pet rent and fees ("per pet"),
 * reserved parking, optional services. Owed only if that applies, so never counted as fixed costs.
 */
const OPTIONAL_RE = /\bper (?:pet|animal)\b|\bpet (?:rent|fee)s?\b|\breserved (?:parking|space|garage)\b|\boptional\b|\bif (?:applicable|elected|requested)\b/i;

function frequencyOf(s: string): Frequency {
  for (const [re, f] of FREQ) if (re.test(s)) return f;
  return "not_stated";
}

/**
 * The schedule words that belong to one amount: a few words before it and the text after it up to
 * the next amount. "A late fee of $75 plus interest at 18% per year" must not make the $75 yearly.
 */
function frequencyNear(sentence: string, index: number, length: number, nextIndex: number | null): Frequency {
  const before = sentence.slice(Math.max(0, index - 28), index);
  const after = sentence.slice(index + length, nextIndex ?? Math.min(sentence.length, index + length + 48));
  const f = frequencyOf(after);
  return f !== "not_stated" ? f : frequencyOf(before.replace(/^.*\$\s?\d[\d,.]*/, ""));
}

/** Characters an extracted value covers in its sentence ("18%/yr" is "18% per year" in the text). */
function valueLength(text: string): number {
  return /^\$/.test(text) ? text.length : text.replace(/\/.*$/, "").length + 1;
}

/**
 * The words that belong to one amount: from the previous amount up to the next one, cut at the
 * first "and", "plus", "or", comma or semicolon after it. In "a refundable deposit of $1,000 and a
 * non-refundable fee of $150", "non-refundable" belongs to the $150 only.
 */
function ownClause(sentence: string, values: Array<{ index: number; text: string }>, vi: number): string {
  const v = values[vi];
  const prev = values[vi - 1];
  const start = prev ? prev.index + valueLength(prev.text) : 0;
  const end = v.index + valueLength(v.text);
  const rest = sentence.slice(end, values[vi + 1]?.index ?? sentence.length);
  const cut = rest.search(/[,;]|\s(?:and|plus|or)\s/i);
  return sentence.slice(start, end) + (cut >= 0 ? rest.slice(0, cut) : rest);
}

/**
 * A schedule stated once for every amount in a sentence: "$65 and $35 are due ... each month".
 * Only read from the words after the last amount, and not when they start right after it
 * ("18% per year" belongs to the 18% alone).
 */
function sharedFrequency(sentence: string, values: Array<{ index: number; text: string; kind: string }>): Frequency {
  const money = values.filter((v) => v.kind === "money");
  if (money.length < 2) return "not_stated";
  const last = values[values.length - 1];
  const tail = sentence.slice(last.index + valueLength(last.text));
  for (const [re, f] of FREQ) {
    const m = re.exec(tail);
    if (m && m.index > 12) return f;
  }
  return "not_stated";
}

function labelFor(f: ViewFinding, s: string, category: FinanceCategory): string {
  const l = s.toLowerCase();
  if (DEDUCTION_RE.test(l) && /\bdeposit\b/.test(l)) return "Deduction from deposit";
  if (/security deposit/.test(l)) return "Security deposit";
  if (/pet deposit/.test(l)) return "Pet deposit";
  if (/\bdeposit\b/.test(l)) return "Deposit";
  if (/retainer/.test(l)) return "Retainer";
  if (/returned|dishono|not hono|insufficient funds|nsf/.test(l)) return "Returned-payment charge";
  if (isMoveOutCharge(s)) return "Late move-out charge";
  if (/late (?:fee|charge)|past due/.test(l)) return category === "interest" ? "Late-payment interest" : "Late fee";
  if (/interest/.test(l)) return "Interest";
  if (/early terminat|terminat/.test(l)) return "Early termination charge";
  if (/application fee/.test(l)) return "Application fee";
  if (/pet rent/.test(l)) return "Pet rent";
  if (/parking/.test(l)) return "Parking";
  // "liquidated damages ... equal to one (1) month's rent" is a penalty sized like rent, not rent.
  if (/liquidated damages/.test(l)) return "Liquidated damages";
  if (/\brent\b/.test(l)) return frequencyOf(s) === "monthly" ? "Monthly rent" : "Rent";
  if (/per hour|hourly/.test(l)) return "Hourly rate";
  // Keep the document's own noun: a "trash charge" stays a charge.
  const fee = /\b([a-z-]+(?:\s[a-z-]+)?)\s+(fee|charge)\b/.exec(l);
  // "... and reservation fee" names a "Reservation fee": connecting words are not part of the name.
  const name = fee?.[1].replace(/^(?:and|or|plus|a|an|the|any|each|per|of|with)\s+/, "");
  if (fee && name && !/^(?:a|the|this|any|such|and|or)$/.test(name)) return `${name[0].toUpperCase()}${name.slice(1)} ${fee[2]}`.replace(/ (an?|the) /, " ");
  return RISK_LABELS[f.risk_type];
}

/**
 * The words that name an amount come before it ("a mandatory trash charge of $35"); words after it
 * ("... due with rent") describe something else. Falls back to the amount's whole clause.
 */
function labelOf(f: ViewFinding, sentence: string, before: string, near: string, category: FinanceCategory): string {
  if (isMoveOutCharge(sentence)) return "Late move-out charge";
  if (category === "interest") return labelFor(f, near, category);
  const named = labelFor(f, before, category);
  return named !== RISK_LABELS[f.risk_type] ? named : labelFor(f, near, category);
}

/** Risk types whose clauses can cost money even when no amount is written. */
const COSTLY_TYPES = new Set(["early_termination", "late_fee", "deposit_forfeiture", "fee_trap", "liability_shift", "payment_obligation"]);

export function buildStatement(findings: ViewFinding[]): FinanceSection[] {
  const rows: FinanceRow[] = [];
  const seen = new Set<string>();
  const facts = factsFrom(findings);
  const quotes = findings.map((f) => f.quote);
  for (const f of findings) {
    let any = false;
    for (const s of splitSentences(f.quote)) {
      const values = extractValues(s);
      const amounts = values.filter((v) => v.kind === "money" || v.kind === "percent");
      const shared = sharedFrequency(s, amounts);
      const inst = installmentsIn(s);
      amounts.forEach((v, vi) => {
        if (v.kind === "money" && !(v.amount && v.amount > 0)) return;
        any = true;
        const key = `${f.id}|${s}|${v.index}`;
        if (seen.has(key)) return;
        seen.add(key);
        // Kind and label come from the amount's own words; conditions and timing can be anywhere in the sentence.
        const near = ownClause(s, amounts, vi);
        const len = valueLength(v.text);
        let category: FinanceCategory;
        let frequency: Frequency = frequencyNear(s, v.index, len, amounts[vi + 1]?.index ?? null);
        if (frequency === "not_stated" && v.kind === "money") frequency = shared;
        // This amount is the installment of "12 installments of $1,050.00 each".
        const installment = inst && v.kind === "money" && inst.index === v.index && inst.amount === v.amount ? inst : null;
        let label: string | null = null;
        if (v.kind === "percent") {
          if (/interest|per annum|per year|annual|apr\b/i.test(near)) {
            category = "interest";
            frequency = "rate";
          } else {
            category = "conditional";
            frequency = "per_occurrence";
          }
        } else if (installment) {
          category = "recurring";
          if (installment.monthly) frequency = "monthly";
          const rent = isRentInstallment(s, installment, quotes);
          label = installment.monthly ? (rent ? "Monthly rent" : "Monthly installment") : rent ? "Rent installment" : "Installment";
        } else if (DEDUCTION_RE.test(near) && /\bdeposit\b/i.test(near)) {
          // Taken out of the deposit when something happens (a card not returned): a conditional charge.
          category = "conditional";
          frequency = "per_occurrence";
          label = "Deduction from deposit";
        } else if (OPTIONAL_RE.test(near)) {
          category = "conditional";
          if (frequency === "not_stated") frequency = /\bone-time\b|\bonce\b/i.test(near) ? "one_time" : "on_event";
        } else if (/non-?refundable/i.test(near)) {
          category = "nonrefundable";
          if (frequency === "not_stated") frequency = "one_time";
        } else if (/\bdeposit\b/i.test(near)) {
          category = "deposit";
          frequency = "one_time";
        } else if (f.risk_type === "late_fee" || f.risk_type === "early_termination" || CONDITION_RE.test(near) || OPENS_WITH_CONDITION.test(s)) {
          category = "conditional";
          // Only a schedule written right after the amount ("$32 per hour") applies to a penalty;
          // "a late fee of $75 applies if a monthly payment ..." is not a monthly charge.
          const attached = FREQ.find(([re]) => (re.exec(s.slice(v.index + len, v.index + len + 24))?.index ?? 99) <= 4)?.[1];
          frequency = attached ?? (/\bone-time\b/i.test(near) ? "one_time" : /terminat|liquidated|break/i.test(near) ? "on_event" : "per_occurrence");
        } else if (frequency !== "not_stated") {
          category = "recurring";
        } else if (UPFRONT_RE.test(near) || UPFRONT_RE.test(s)) {
          category = "upfront";
          frequency = "one_time";
        } else {
          // An amount is quoted but when it is owed is not: listed as an obligation with unknown terms.
          category = "unknown";
        }
        rows.push({
          key,
          category,
          label: label ?? labelOf(f, s, s.slice(vi > 0 ? amounts[vi - 1].index + valueLength(amounts[vi - 1].text) : 0, v.index), near, category),
          amountText: v.text,
          amount: v.kind === "money" ? v.amount ?? null : null,
          frequency,
          basis: "quoted",
          findingId: f.id,
          page: f.page,
          sentence: s,
          quote: f.quote,
        });
      });
    }
    const t = facts.termination;
    if (!any && t?.monthsOfRent && t.source.findingId === f.id && facts.monthlyRent) {
      // "two months' rent": no dollar figure in the quote, but the rent is quoted elsewhere.
      const v = t.monthsOfRent * facts.monthlyRent.amount;
      rows.push({
        key: `${f.id}|calc`,
        category: "conditional",
        label: "Early termination charge",
        amountText: money(v),
        amount: v,
        frequency: "on_event",
        basis: "calculated",
        work: `${t.monthsOfRent} × ${money(facts.monthlyRent.amount)} (monthly rent quoted on page ${facts.monthlyRent.source.page})`,
        findingId: f.id,
        page: f.page,
        sentence: f.shortQuote,
        quote: f.quote,
      });
      continue;
    }
    if (!any && COSTLY_TYPES.has(f.risk_type)) {
      rows.push({
        key: `${f.id}|none`,
        category: "unknown",
        label: RISK_LABELS[f.risk_type],
        amountText: "Not stated",
        amount: null,
        frequency: "not_stated",
        basis: "not_stated",
        findingId: f.id,
        page: f.page,
        sentence: f.shortQuote,
        quote: f.quote,
      });
    }
  }

  return ORDER.map((category) => {
    const list = rows.filter((r) => r.category === category);
    const info = CATEGORY_INFO[category];
    let total: FinanceSection["total"] = null;
    let noTotal: string | null = null;
    // A total of one amount says nothing new; totals start at two.
    if (list.length > 1 && (category === "recurring" || category === "upfront" || category === "deposit")) {
      const amounts = list.map((r) => (r.basis === "quoted" ? r.amount : null));
      const freqs = new Set(list.map((r) => r.frequency));
      if (amounts.some((a) => a === null)) noTotal = "Not totaled: some amounts are not quoted dollar figures.";
      else if (freqs.size > 1) noTotal = "Not totaled: these amounts are owed on different schedules.";
      else if (new Set(amounts).size < amounts.length) noTotal = "Not totaled: two clauses quote the same amount and may describe the same payment.";
      else {
        const sum = (amounts as number[]).reduce((s, a) => s + a, 0);
        const per = list[0].frequency === "monthly" ? " per month" : list[0].frequency === "annual" ? " per year" : "";
        total = {
          amount: sum,
          text: `${money(sum)}${per}`,
          work: `Sum of ${list.length} quoted amounts: ${list.map((r) => r.amountText).join(" + ")}`,
          basis: "calculated",
        };
      }
    } else if (list.length && category === "conditional") {
      noTotal = "Not totaled: each applies only if its own condition happens.";
    }
    return { category, title: info.title, note: info.note, rows: list, total, noTotal };
  });
}

export const FREQUENCY_LABEL: Record<Frequency, string> = {
  monthly: "Monthly",
  annual: "Yearly",
  weekly: "Weekly",
  hourly: "Hourly",
  daily: "Daily",
  per_occurrence: "Each time",
  on_event: "If triggered",
  one_time: "Once",
  rate: "Rate",
  not_stated: "Not stated",
};
