/**
 * Pure helper: Scenario Lab. Reads the facts a scenario needs from verified findings (each fact
 * keeps the quote it came from), then works out consequences with plain arithmetic. No model is
 * involved, and nothing is added together unless the quoted clause says it is.
 *
 * Every figure says where it came from:
 *   quoted      the number appears in a verified quote
 *   calculated  arithmetic on quoted numbers and/or the user's inputs
 *   input       a value the user typed or chose
 *
 * The scenario set is generic (termination, late payment, late move-out, returned payment,
 * renewal); the parsers
 * look for clause language, not a contract type, so other agreements with the same clauses work.
 */
import { addDays, formatIso, isIsoDate, subtractBusinessDays } from "./calendar/schedule";
import { extractValues } from "./extract";
import type { ViewFinding } from "./findings";
import { splitSentences } from "./sentences";

export type Basis = "quoted" | "calculated" | "input";

export interface Source {
  findingId: string;
  page: number;
  quote: string;
}

export interface Figure {
  label: string;
  /** Dollars, or null for a non-money figure (a date, a count). */
  amount: number | null;
  text: string;
  basis: Basis;
  /** How a calculated figure was worked out, e.g. "2 × $1,850". */
  work?: string;
  source?: Source;
}

export interface ScenarioResult {
  /** False when the contract has no verified clause for this scenario. */
  available: boolean;
  headline: Figure | null;
  lines: Figure[];
  /** Amounts shown for comparison but not part of the headline (never silently added). */
  notIncluded: Figure[];
  explanation: string;
  assumptions: string[];
  limitations: string[];
  sources: Source[];
}

const NUMBER_WORDS: Record<string, number> = {
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
  eleven: 11, twelve: 12, fifteen: 15, twenty: 20, thirty: 30, sixty: 60, ninety: 90, a: 1, an: 1,
  first: 1, second: 2, third: 3, fourth: 4, fifth: 5, sixth: 6, seventh: 7, eighth: 8, ninth: 9, tenth: 10, fifteenth: 15,
};

function num(word: string | undefined): number | null {
  if (!word) return null;
  const w = word.toLowerCase();
  if (/^\d+(?:\.\d+)?$/.test(w)) return Number(w);
  return NUMBER_WORDS[w] ?? null;
}

export function money(n: number): string {
  const cents = Math.round(n * 100) % 100 !== 0;
  return n.toLocaleString("en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: cents ? 2 : 0,
    maximumFractionDigits: 2,
  });
}

const src = (f: ViewFinding): Source => ({ findingId: f.id, page: f.page, quote: f.quote });

const NUM_WORD = "(\\d+|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|fifteen|twenty|thirty|sixty|ninety)";

export interface Installments {
  count: number;
  amount: number;
  /** The sentence says "monthly", or there are 12 (a year of monthly installments). */
  monthly: boolean;
  /** Where the installment's "$" starts in the sentence. */
  index: number;
}

/** "12 installments of $1,050.00 each", "twelve (12) equal monthly installments of $1,200". */
const INSTALLMENTS_RE = new RegExp(
  `\\b${NUM_WORD}\\s*(?:\\(\\d{1,2}\\)\\s*)?(?:(?:equal|consecutive)\\s+)*(monthly\\s+)?(?:rent(?:al)?\\s+)?installments?\\s+of\\s+\\$\\s?(\\d{1,3}(?:,\\d{3})+|\\d+)(\\.\\d{1,2})?`,
  "i"
);

/** The installment plan a sentence states, if any. */
export function installmentsIn(s: string): Installments | null {
  const m = INSTALLMENTS_RE.exec(s);
  if (!m) return null;
  const count = num(m[1]);
  const amount = Number(`${m[3].replace(/,/g, "")}${m[4] ?? ""}`);
  if (!count || count < 2 || !amount) return null;
  return { count, amount, monthly: Boolean(m[2]) || count === 12, index: m.index + m[0].indexOf("$") };
}

/** Totals quoted as the rent for the whole term: "Your rent for the term is $12,600.00". */
function termRents(quotes: string[]): number[] {
  const out: number[] = [];
  for (const q of quotes) {
    for (const m of q.matchAll(/\b(?:total\s+)?rent\b[^.$]{0,40}?\b(?:term|lease)\b[^.$]{0,20}?\$\s?(\d{1,3}(?:,\d{3})+|\d+)(\.\d{1,2})?/gi)) {
      out.push(Number(`${m[1].replace(/,/g, "")}${m[2] ?? ""}`));
    }
  }
  return out;
}

/**
 * Installments are rent when their sentence says rent, or when count × amount equals a rent for the
 * term quoted elsewhere (12 × $1,050 = $12,600): forms often split those into two sentences.
 */
export function isRentInstallment(sentence: string, inst: Installments, quotes: string[]): boolean {
  if (/\brent(?:al)?\b/i.test(sentence)) return true;
  const total = inst.count * inst.amount;
  return termRents(quotes).some((t) => Math.abs(t - total) < 1);
}

/** The unit a charge accrues in: "$32 per hour", "$10 a day", "$50/week". */
export type RateUnit = "hour" | "day" | "week";
export interface Rate {
  amount: number;
  per: RateUnit;
}

const UNIT: Record<string, RateUnit> = { hour: "hour", hr: "hour", hourly: "hour", day: "day", daily: "day", week: "week", weekly: "week" };
// Monthly rates are left out on purpose: "$1,850 monthly" in a late-fee sentence is usually the rent.
const RATE_RE = /\$\s?(\d[\d,]*(?:\.\d{1,2})?)\s*(?:(?:per|each|an?|every)\s+|\/\s*)(hour|hr|day|week)\b|\$\s?(\d[\d,]*(?:\.\d{1,2})?)\s+(hourly|daily|weekly)\b/i;

/** The first per-hour, per-day or per-week charge in a sentence, and where it starts. */
function rateIn(s: string): { rate: Rate; index: number } | null {
  const m = RATE_RE.exec(s);
  if (!m) return null;
  return { rate: { amount: Number((m[1] ?? m[3]).replace(/,/g, "")), per: UNIT[(m[2] ?? m[4]).toLowerCase()] }, index: m.index };
}

const MOVE_OUT_RE = /\bvacat\w*|\bmov(?:e|es|ing)[-\s]?out\b|\bcheck(?:s|ing)?[-\s]?out\b|\bhold(?:s|ing)?[-\s]?over\b|\bremain(?:s|ing)? in (?:the )?(?:premises|unit|room|apartment|possession)|\bsurrender\w*/i;
const PAYMENT_LATE_RE = /\b(?:rent|payments?|installments?|balance)\b.{0,60}\b(?:late|past due|overdue|delinquent|unpaid|not (?:paid|received))\b|\b(?:late|past due|overdue)\b.{0,40}\b(?:rent|payments?|installments?)\b/i;

/**
 * A charge for paying late: payment wording ("rent ... past due", "payment remains unpaid"), or a
 * "late fee" not tied to some other kind of lateness. A "late cancellation charge" is not one.
 */
function isLatePayment(s: string): boolean {
  if (PAYMENT_LATE_RE.test(s)) return true;
  return /\blate (?:fee|charge|payment)s?\b|\bdelinquen\w*|\bpast due\b|\boverdue\b/i.test(s) && !/\bcancel\w*|\barriv\w*|check-?in|registration|submission|application|enroll\w*/i.test(s);
}

/**
 * A charge for staying past a move-out or check-out deadline (late vacating, holding over), as
 * opposed to paying late. "Students vacating after 12:00 Noon ... will be assessed a late charge
 * of $32 per hour" is a move-out charge, not a late-payment fee.
 */
export function isMoveOutCharge(s: string): boolean {
  if (!MOVE_OUT_RE.test(s) || PAYMENT_LATE_RE.test(s)) return false;
  if (!/\$\s?\d/.test(s)) return false;
  return /\blate\b|\bhold(?:s|ing)?[-\s]?over\b/i.test(s) || (rateIn(s) !== null && /\bafter\b|\bbeyond\b|\bpast\b|\bremain/i.test(s));
}

/** "after 12:00 Noon on Saturday, June 12, 2027, will be ..." -> "12:00 Noon on Saturday, June 12, 2027" */
function quotedDeadline(s: string): string | undefined {
  const m = /\bafter\s+(.{4,80}?),?\s+(?:will|shall|must|may|is|are)\b/i.exec(s);
  return m && /\d|noon|midnight|a\.?m\.?|p\.?m\.?/i.test(m[1]) ? m[1].trim() : undefined;
}

export interface ContractFacts {
  monthlyRent?: { amount: number; source: Source };
  termination?: {
    /** "two months' rent" */
    monthsOfRent?: number;
    /** A flat dollar fee written in the clause. */
    flatFee?: number;
    /** What the clause says about rent for the rest of the term. */
    remainingRent: "added" | "replaced" | "unstated";
    source: Source;
  };
  lateFee?: {
    flat?: number;
    /** A charge that accrues per hour, day or week late. */
    rate?: Rate;
    percentOfRent?: number;
    /** Days after the due date before the late charge applies ("more than five days past due"). */
    graceDays?: number;
    source: Source;
  };
  interest?: { annualPercent: number; source: Source };
  /** Staying past a move-out or check-out deadline. */
  lateMoveOut?: {
    flat?: number;
    rate?: Rate;
    /** The deadline as the clause words it, when it does. */
    deadline?: string;
    source: Source;
  };
  returnedPayment?: { amount: number; source: Source };
  renewal?: {
    noticeDays?: number;
    business?: boolean;
    termMonths?: number;
    source: Source;
  };
}

/** Pull scenario facts from verified findings. Findings arrive ranked; the first match wins. */
export function factsFrom(findings: ViewFinding[]): ContractFacts {
  const facts: ContractFacts = {};

  // Monthly rent: a quoted amount in a sentence that names rent and a monthly schedule.
  for (const f of findings) {
    if (facts.monthlyRent) break;
    for (const s of splitSentences(f.quote)) {
      if (!/\brent\b/i.test(s) || !/\b(?:monthly|per month|each month|a month|every month)\b/i.test(s)) continue;
      if (/\b(?:late|fee|deposit|penalt|terminat)\w*/i.test(s) && !/monthly rent|rent is \$/i.test(s)) continue;
      // "Monthly Pet Rent: $30.00 per pet", "Reserved Parking Monthly Rent: $30.00" are add-ons, not the rent.
      if (/\b(?:pet|parking|garage|storage|carport)\s+(?:monthly\s+)?rent\b|\bper pet\b/i.test(s)) continue;
      const m = extractValues(s).find((v) => v.kind === "money" && (v.amount ?? 0) > 0);
      if (m?.amount) {
        facts.monthlyRent = { amount: m.amount, source: src(f) };
        break;
      }
    }
  }
  // Rent paid in monthly installments: "payable ... in 12 installments of $1,050.00 each".
  const quotes = findings.map((f) => f.quote);
  for (const f of findings) {
    if (facts.monthlyRent) break;
    for (const s of splitSentences(f.quote)) {
      const inst = installmentsIn(s);
      if (inst?.monthly && isRentInstallment(s, inst, quotes)) {
        facts.monthlyRent = { amount: inst.amount, source: src(f) };
        break;
      }
    }
  }

  for (const f of findings) {
    const q = f.quote;
    const lower = q.toLowerCase();

    if (!facts.termination && (f.risk_type === "early_termination" || /terminat\w* early|early terminat|break (?:the|this) lease/i.test(q))) {
      const months = new RegExp(`${NUM_WORD}\\s*(?:\\(\\d+\\)\\s*)?(?:full\\s+)?months?['’]?\\s*(?:of\\s+)?(?:the\\s+)?(?:monthly\\s+)?(?:rent|rental)`, "i").exec(q);
      const flat = extractValues(q).find((v) => v.kind === "money" && (v.amount ?? 0) > 0);
      const remaining = /in addition to|plus (?:all |any )?(?:remaining|unpaid|future) rent|remain(?:s)? (?:liable|responsible) for (?:the )?(?:remaining|all|future)? ?rent/i.test(q)
        ? "added"
        : /in lieu of|instead of|in full satisfaction|releas\w+ (?:tenant |you )?from (?:all |any )?(?:further|remaining|future)/i.test(q)
          ? "replaced"
          : "unstated";
      if (months || flat) {
        facts.termination = {
          monthsOfRent: months ? num(months[1]) ?? undefined : undefined,
          flatFee: months ? undefined : flat?.amount,
          remainingRent: remaining,
          source: src(f),
        };
      }
    }

    if (!facts.returnedPayment && /returned|dishono(?:u)?red|not hono(?:u)?red|insufficient funds|\bnsf\b|bounced/i.test(q)) {
      for (const s of splitSentences(q)) {
        if (!/returned|dishono(?:u)?red|not hono(?:u)?red|insufficient funds|\bnsf\b|bounced/i.test(s)) continue;
        const m = extractValues(s).find((v) => v.kind === "money");
        if (m?.amount) {
          facts.returnedPayment = { amount: m.amount, source: src(f) };
          break;
        }
      }
    }

    if (f.risk_type === "late_fee" || /\blate (?:fee|charge)|past due|delinquen/i.test(lower) || MOVE_OUT_RE.test(q)) {
      for (const s of splitSentences(q)) {
        if (isMoveOutCharge(s)) {
          if (!facts.lateMoveOut) {
            const r = rateIn(s);
            const flat = extractValues(s).find((v) => v.kind === "money" && (v.amount ?? 0) > 0 && v.index !== r?.index);
            facts.lateMoveOut = { flat: flat?.amount, rate: r?.rate, deadline: quotedDeadline(s), source: src(f) };
          }
          continue;
        }
        if (!isLatePayment(s)) continue;
        if (/returned|dishono|not honored|insufficient funds/i.test(s)) continue;
        const values = extractValues(s);
        const pct = /(\d+(?:\.\d+)?)\s?%\s*(?:of\s+(?:the\s+)?(?:monthly\s+)?rent)/i.exec(s);
        const rate = rateIn(s);
        const flat = values.find((v) => v.kind === "money" && v.index !== rate?.index);
        const grace =
          new RegExp(`more than\\s+${NUM_WORD}\\s*(?:\\(\\d+\\)\\s*)?(?:calendar\\s+)?days?`, "i").exec(s) ??
          new RegExp(`(?:within|after)\\s+${NUM_WORD}\\s*(?:\\(\\d+\\)\\s*)?(?:calendar\\s+)?days?`, "i").exec(s) ??
          // "unpaid after the fifth calendar day following its due date"
          /\bafter the (first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth|fifteenth|\d{1,2})(?:st|nd|rd|th)?\s+(?:calendar\s+)?day\b/i.exec(s);
        if (!facts.lateFee && (flat || pct || rate)) {
          facts.lateFee = {
            flat: flat?.amount,
            rate: rate?.rate,
            percentOfRent: pct ? Number(pct[1]) : undefined,
            graceDays: grace ? num(grace[1]) ?? undefined : undefined,
            source: src(f),
          };
        }
        const interest = /(\d+(?:\.\d+)?)\s?(?:%|percent)\s*(?:per\s+(?:year|annum)|annual(?:ly)?|a\s+year|apr)/i.exec(s);
        if (!facts.interest && interest) facts.interest = { annualPercent: Number(interest[1]), source: src(f) };
      }
    }

    if (!facts.renewal && (f.risk_type === "auto_renewal" || /renew/i.test(lower))) {
      if (f.risk_type === "auto_renewal" || /renews? automatically|automatic(?:ally)? renew|successive/i.test(q)) {
        const days = extractValues(q).find((v) => v.kind === "days");
        let termMonths: number | undefined;
        const years = new RegExp(`(?:successive|additional|further|another)\\s+${NUM_WORD}[-\\s]years?`, "i").exec(q);
        const months = new RegExp(`(?:successive|additional|further|another)\\s+${NUM_WORD}[-\\s]months?`, "i").exec(q);
        if (years) termMonths = (num(years[1]) ?? 0) * 12 || undefined;
        else if (months) termMonths = num(months[1]) ?? undefined;
        else if (/month[-\s]to[-\s]month/i.test(q)) termMonths = 1;
        else if (/year[-\s]to[-\s]year|annual(?:ly)? renew/i.test(q)) termMonths = 12;
        facts.renewal = {
          noticeDays: days?.days,
          business: days ? /business|working/i.test(days.text) : undefined,
          termMonths,
          source: src(f),
        };
      }
    }
  }
  return facts;
}

function empty(explanation: string, limitations: string[] = []): ScenarioResult {
  return { available: false, headline: null, lines: [], notIncluded: [], explanation, assumptions: [], limitations, sources: [] };
}

function rentFigure(facts: ContractFacts, rentInput: number | undefined): Figure | null {
  if (rentInput !== undefined && rentInput > 0) {
    const quoted = facts.monthlyRent?.amount === rentInput;
    return {
      label: "Monthly rent",
      amount: rentInput,
      text: money(rentInput),
      basis: quoted ? "quoted" : "input",
      source: quoted ? facts.monthlyRent?.source : undefined,
    };
  }
  if (facts.monthlyRent) {
    return { label: "Monthly rent", amount: facts.monthlyRent.amount, text: money(facts.monthlyRent.amount), basis: "quoted", source: facts.monthlyRent.source };
  }
  return null;
}

// ------------------------------------------------------------------ early termination

export function earlyTermination(facts: ContractFacts, input: { rent?: number; monthsRemaining: number }): ScenarioResult {
  const t = facts.termination;
  if (!t) return empty("No verified clause sets a charge for ending the agreement early.", ["FinePrint did not verify a termination charge in this document. That does not mean none exists: check the termination section yourself."]);
  const rent = rentFigure(facts, input.rent);
  const lines: Figure[] = [];
  const notIncluded: Figure[] = [];
  const assumptions: string[] = [];
  const limitations: string[] = [];
  const sources: Source[] = [t.source];
  let headline: Figure | null = null;

  if (t.monthsOfRent) {
    if (!rent) {
      return {
        ...empty(`The clause sets the fee at ${t.monthsOfRent} month${t.monthsOfRent === 1 ? "" : "s"} of rent, but no monthly rent was verified. Enter the rent to calculate it.`),
        available: true,
        sources,
        limitations: ["Monthly rent is needed to turn the clause into a dollar amount."],
      };
    }
    if (rent.source) sources.push(rent.source);
    lines.push(rent);
    lines.push({ label: "Months of rent in the clause", amount: null, text: String(t.monthsOfRent), basis: "quoted", source: t.source });
    const fee = t.monthsOfRent * (rent.amount ?? 0);
    headline = { label: "Early termination fee", amount: fee, text: money(fee), basis: "calculated", work: `${t.monthsOfRent} × ${rent.text}`, source: t.source };
    if (rent.basis === "input") assumptions.push(`Uses the monthly rent you entered (${rent.text}); it was not taken from the document.`);
  } else if (t.flatFee) {
    headline = { label: "Early termination fee", amount: t.flatFee, text: money(t.flatFee), basis: "quoted", source: t.source };
  }

  const remainingRent = rent && input.monthsRemaining > 0 ? input.monthsRemaining * (rent.amount ?? 0) : null;
  const remainingFigure: Figure | null =
    remainingRent !== null
      ? { label: `Rent for the remaining ${input.monthsRemaining} month${input.monthsRemaining === 1 ? "" : "s"}`, amount: remainingRent, text: money(remainingRent), basis: "calculated", work: `${input.monthsRemaining} × ${rent!.text}` }
      : null;

  let explanation = headline ? `Ending early costs ${headline.text} under the quoted clause.` : "The clause sets a charge for ending early.";
  if (t.remainingRent === "added" && remainingFigure && headline) {
    lines.push(remainingFigure);
    const total = (headline.amount ?? 0) + (remainingFigure.amount ?? 0);
    explanation = `The clause says remaining rent is owed in addition to the fee: ${headline.text} plus ${remainingFigure.text}.`;
    headline = { ...headline, label: "Fee plus remaining rent", amount: total, text: money(total), basis: "calculated", work: `${headline.text} + ${remainingFigure.text}` };
    assumptions.push("Assumes the unit is not re-rented sooner; the clause may reduce what is owed if it is.");
  } else if (t.remainingRent === "replaced") {
    explanation += " The clause says the fee is instead of further rent.";
  } else {
    if (remainingFigure) notIncluded.push(remainingFigure);
    limitations.push("The clause does not say whether rent for the rest of the term is also owed. The fee is shown on its own; ask the other party before relying on it.");
  }
  if (!t.monthsOfRent && !t.flatFee) limitations.push("No amount could be read from the clause.");
  limitations.push("Notice requirements in other clauses may also apply.");
  return { available: true, headline, lines, notIncluded, explanation, assumptions, limitations, sources };
}

// ------------------------------------------------------------------ late payment

export function latePayment(facts: ContractFacts, input: { rent?: number; daysLate: number }): ScenarioResult {
  const lf = facts.lateFee;
  const ir = facts.interest;
  if (!lf && !ir) return empty("No verified clause sets a late fee or interest on late payments.", ["FinePrint did not verify a late-payment charge in this document. Check the payment section yourself."]);
  const rent = rentFigure(facts, input.rent);
  const lines: Figure[] = [];
  const assumptions: string[] = [];
  const limitations: string[] = [];
  const sources: Source[] = [];
  const days = Math.max(0, Math.round(input.daysLate));
  const grace = lf?.graceDays;

  const applies = grace === undefined ? days > 0 : days > grace;
  if (lf) {
    sources.push(lf.source);
    if (grace !== undefined) {
      lines.push({ label: "Grace period in the clause", amount: null, text: `${grace} day${grace === 1 ? "" : "s"}`, basis: "quoted", source: lf.source });
    } else {
      assumptions.push("The clause does not state a grace period, so the late fee is counted from the first late day.");
    }
  }
  lines.push({ label: "Days late", amount: null, text: String(days), basis: "input" });

  let total = 0;
  if (lf && applies) {
    if (lf.flat) {
      lines.push({ label: "Late fee", amount: lf.flat, text: money(lf.flat), basis: "quoted", source: lf.source });
      total += lf.flat;
    }
    if (lf.percentOfRent !== undefined) {
      if (rent) {
        const v = (lf.percentOfRent / 100) * (rent.amount ?? 0);
        lines.push({ label: `Late fee (${lf.percentOfRent}% of rent)`, amount: v, text: money(v), basis: "calculated", work: `${lf.percentOfRent}% × ${rent.text}`, source: lf.source });
        total += v;
      } else limitations.push("The late fee is a percentage of rent, and no monthly rent was verified. Enter the rent to include it.");
    }
    if (lf.rate) {
      const lateDays = grace !== undefined ? days - grace : days;
      const { amount, per } = lf.rate;
      // The input is days late; hourly and weekly charges are converted, and the conversion is stated.
      const n = per === "day" ? lateDays : per === "hour" ? lateDays * 24 : Math.ceil(lateDays / 7);
      const v = amount * n;
      const label = per === "day" ? "Daily late charge" : per === "hour" ? "Hourly late charge" : "Weekly late charge";
      lines.push({ label: `${label} (${n} ${per}${n === 1 ? "" : "s"})`, amount: v, text: money(v), basis: "calculated", work: `${n} × ${money(amount)}`, source: lf.source });
      total += v;
      if (per === "hour") assumptions.push("The clause charges by the hour, so each late day is counted as 24 hours.");
      if (per === "week") assumptions.push("Each started week is counted as a full week; the clause does not say how part of a week is charged.");
      if (grace !== undefined) assumptions.push(`${label}s are counted from the end of the grace period.`);
    }
  }
  if (ir && applies) {
    if (ir.source.findingId !== lf?.source.findingId) sources.push(ir.source);
    if (rent) {
      const v = (rent.amount ?? 0) * (ir.annualPercent / 100) * (days / 365);
      lines.push({ label: `Interest at ${ir.annualPercent}% per year`, amount: v, text: money(v), basis: "calculated", work: `${rent.text} × ${ir.annualPercent}% × ${days}/365`, source: ir.source });
      total += v;
      assumptions.push("Interest is simple interest on one month's rent, counted from the due date on a 365-day year. The clause does not say how interest is calculated.");
    } else limitations.push("Interest is charged on the amount owed, and no monthly rent was verified. Enter the rent to include it.");
  }
  if (rent?.basis === "input") assumptions.push(`Uses the monthly rent you entered (${rent.text}).`);
  if (rent?.source) sources.push(rent.source);

  const headline: Figure = {
    label: applies ? "Late charges" : "Late charges (none yet)",
    amount: total,
    text: money(total),
    basis: lines.some((l) => l.basis === "calculated") || lines.filter((l) => l.amount !== null).length > 1 ? "calculated" : "quoted",
    work: lines.filter((l) => l.amount !== null).map((l) => l.text).join(" + ") || undefined,
  };
  const explanation = applies
    ? `Paying ${days} day${days === 1 ? "" : "s"} late triggers ${headline.text} under the quoted terms${grace !== undefined ? ` (the charge starts after ${grace} days)` : ""}.`
    : `At ${days} day${days === 1 ? "" : "s"} late you are still inside the ${grace}-day grace period in the clause.`;
  limitations.push("Rent that stays unpaid can lead to other consequences in the agreement (for example default or eviction terms) that are not modeled here.");
  return { available: true, headline, lines, notIncluded: [], explanation, assumptions, limitations, sources };
}

// ------------------------------------------------------------------ late move-out

export function lateMoveOut(facts: ContractFacts, input: { late: number }): ScenarioResult {
  const m = facts.lateMoveOut;
  if (!m) return empty("No verified clause sets a charge for moving out late.", ["FinePrint did not verify a late move-out or holdover charge in this document. Check the move-out section yourself."]);
  const lines: Figure[] = [];
  const assumptions: string[] = [];
  const limitations: string[] = [];
  const n = Math.max(0, Math.round(input.late));
  if (m.deadline) lines.push({ label: "Move-out deadline in the clause", amount: null, text: m.deadline, basis: "quoted", source: m.source });

  let total = 0;
  const work: string[] = [];
  const late = m.rate ? n > 0 : true;
  if (m.rate) {
    const { amount, per } = m.rate;
    lines.push({ label: `Charge per ${per}`, amount, text: money(amount), basis: "quoted", source: m.source });
    lines.push({ label: `${per[0].toUpperCase()}${per.slice(1)}s late`, amount: null, text: String(n), basis: "input" });
    total += amount * n;
    work.push(`${n} × ${money(amount)}`);
    if (per === "hour") assumptions.push("Counts whole hours. The clause does not say whether part of an hour is charged as a full hour.");
    if (per === "week") assumptions.push("Counts whole weeks. The clause does not say whether part of a week is charged as a full week.");
  }
  if (m.flat) {
    lines.push({ label: m.rate ? "One-time late move-out charge" : "Late move-out charge", amount: m.flat, text: money(m.flat), basis: "quoted", source: m.source });
    if (late) {
      total += m.flat;
      work.push(money(m.flat));
    }
    if (m.rate) assumptions.push("The one-time charge is added once, as soon as you are late.");
  }
  const headline: Figure = {
    label: late ? "Late move-out charges" : "Late move-out charges (none yet)",
    amount: total,
    text: money(total),
    basis: m.rate ? "calculated" : "quoted",
    work: m.rate ? work.join(" + ") : undefined,
    source: m.source,
  };
  const unit = m.rate ? `${m.rate.per}${n === 1 ? "" : "s"}` : "";
  const explanation = m.rate
    ? n > 0
      ? `Moving out ${n} ${unit} late costs ${headline.text} under the quoted clause (${money(m.rate.amount)} per ${m.rate.per}).`
      : `Moving out by the deadline avoids the charge; each ${m.rate.per} late adds ${money(m.rate.amount)}.`
    : `Moving out late triggers the quoted ${headline.text} charge.`;
  if (m.rate && !/maximum|not to exceed|up to|\bcap(?:ped)?\b/i.test(m.source.quote)) limitations.push("The clause states no maximum for this charge.");
  limitations.push("Other move-out terms (cleaning, damage, rent for extra time) may also apply and are not modeled here.");
  return { available: true, headline, lines, notIncluded: [], explanation, assumptions, limitations, sources: [m.source] };
}

// ------------------------------------------------------------------ returned payment

export function returnedPayment(facts: ContractFacts, input: { count: number }): ScenarioResult {
  const rp = facts.returnedPayment;
  if (!rp) return empty("No verified clause sets a charge for a returned or dishonored payment.", ["FinePrint did not verify a returned-payment charge in this document."]);
  const n = Math.max(1, Math.round(input.count));
  const total = rp.amount * n;
  return {
    available: true,
    headline: { label: "Returned-payment charges", amount: total, text: money(total), basis: n === 1 ? "quoted" : "calculated", work: n === 1 ? undefined : `${n} × ${money(rp.amount)}`, source: rp.source },
    lines: [
      { label: "Charge per returned payment", amount: rp.amount, text: money(rp.amount), basis: "quoted", source: rp.source },
      { label: "Returned payments", amount: null, text: String(n), basis: "input" },
    ],
    notIncluded: [],
    explanation: `${n} returned payment${n === 1 ? "" : "s"} cost${n === 1 ? "s" : ""} ${money(total)} under the quoted clause.`,
    assumptions: n > 1 ? ["Assumes the same charge applies to each returned payment, as the clause describes a per-payment charge."] : [],
    limitations: ["A returned payment may also make rent late. Late charges are not added here; see the Late payment scenario.", "Your bank may charge its own fee, which is not part of this agreement."],
    sources: [rp.source],
  };
}

// ------------------------------------------------------------------ missed renewal deadline

export function missedRenewal(facts: ContractFacts, input: { rent?: number; termEnd?: string }): ScenarioResult {
  const r = facts.renewal;
  if (!r) return empty("No verified clause renews the agreement automatically.", ["FinePrint did not verify an automatic-renewal clause in this document."]);
  const rent = rentFigure(facts, input.rent);
  const lines: Figure[] = [];
  const assumptions: string[] = [];
  const limitations: string[] = [];
  const sources: Source[] = [r.source];
  if (rent?.source) sources.push(rent.source);

  if (r.noticeDays !== undefined) {
    lines.push({ label: "Notice required", amount: null, text: `${r.noticeDays} ${r.business ? "business" : ""} days`.replace(/\s+/g, " "), basis: "quoted", source: r.source });
  } else limitations.push("The clause does not state a notice period that could be read as a number of days.");

  let deadline: string | null = null;
  if (input.termEnd && isIsoDate(input.termEnd)) {
    lines.push({ label: "Term ends", amount: null, text: formatIso(input.termEnd), basis: "input" });
    if (r.noticeDays !== undefined) {
      deadline = r.business ? subtractBusinessDays(input.termEnd, r.noticeDays) : addDays(input.termEnd, -r.noticeDays);
      lines.push({ label: "Last day to give notice", amount: null, text: formatIso(deadline), basis: "calculated", work: `${formatIso(input.termEnd)} − ${r.noticeDays} ${r.business ? "business" : "calendar"} days` });
      if (!r.business) assumptions.push("The clause says days without saying business days, so calendar days are counted. Giving notice earlier is safer.");
      else assumptions.push("Business days skip weekends; public holidays are not known, so the date may need to be earlier.");
    }
  } else {
    limitations.push("Enter the date the current term ends to see the last day to give notice.");
  }

  let headline: Figure | null = null;
  if (r.termMonths && rent) {
    lines.push(rent);
    const v = r.termMonths * (rent.amount ?? 0);
    headline = {
      label: `Rent committed for another ${r.termMonths === 12 ? "year" : `${r.termMonths}-month term`}`,
      amount: v,
      text: money(v),
      basis: "calculated",
      work: `${r.termMonths} × ${rent.text}`,
      source: r.source,
    };
    assumptions.push("Assumes rent stays the same for the renewed term; the agreement may allow an increase at renewal.");
    if (rent.basis === "input") assumptions.push(`Uses the monthly rent you entered (${rent.text}).`);
  } else if (!r.termMonths) {
    limitations.push("The clause's renewal term length could not be read as a number of months.");
  } else {
    limitations.push("No monthly rent was verified. Enter the rent to see the renewed-term commitment.");
  }
  limitations.push("Ending the renewed term early would fall under the early-termination terms instead.");

  const explanation = headline
    ? `If notice is not given in time, the agreement renews and commits you to ${headline.text} of rent${deadline ? `; notice must arrive by ${formatIso(deadline)}` : ""}.`
    : `If notice is not given in time, the agreement renews for another term${deadline ? `; notice must arrive by ${formatIso(deadline)}` : ""}.`;
  return { available: true, headline, lines, notIncluded: [], explanation, assumptions, limitations, sources };
}

export const SCENARIOS = [
  { id: "termination", label: "Early termination", blurb: "Ending the agreement before the term is over" },
  { id: "late", label: "Late payment", blurb: "Paying after the due date" },
  { id: "moveout", label: "Late move-out", blurb: "Leaving after the move-out deadline" },
  { id: "returned", label: "Returned payment", blurb: "A check or transfer that bounces" },
  { id: "renewal", label: "Missed renewal deadline", blurb: "Not giving notice before the term ends" },
] as const;

export type ScenarioId = (typeof SCENARIOS)[number]["id"];

export function scenarioAvailable(facts: ContractFacts, id: ScenarioId): boolean {
  switch (id) {
    case "termination":
      return Boolean(facts.termination);
    case "late":
      return Boolean(facts.lateFee || facts.interest);
    case "moveout":
      return Boolean(facts.lateMoveOut);
    case "returned":
      return Boolean(facts.returnedPayment);
    case "renewal":
      return Boolean(facts.renewal);
  }
}
