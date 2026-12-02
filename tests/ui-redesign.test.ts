import { describe, it } from "node:test";
import assert from "node:assert/strict";
import type { DocumentPage, FindingRecord, ScanEvent } from "@fineprint/shared";
import { toViewFindings } from "../apps/web/src/lib/findings.ts";
import { initialProgress, reduceProgress } from "../apps/web/src/lib/progress.ts";
import { buildSkeleton, locateAll, locateQuote, locateSensitive } from "../apps/web/src/lib/pdfText.ts";
import {
  earlyTermination,
  factsFrom,
  lateMoveOut,
  latePayment,
  missedRenewal,
  returnedPayment,
  scenarioAvailable,
} from "../apps/web/src/lib/scenarios.ts";
import { buildStatement } from "../apps/web/src/lib/finances.ts";
import { guidanceFor } from "../apps/web/src/lib/guidance.ts";
import { compareDocuments, similarity, wordDiff } from "../apps/web/src/lib/compare.ts";

let n = 0;
function rec(p: Partial<FindingRecord> & Pick<FindingRecord, "risk_type" | "quote" | "page">): FindingRecord {
  return { id: `f${++n}`, scan_id: "s", severity: "medium", plain_english: "x", grounded: true, ...p };
}

/** The findings a real scan of apps/web/public/sample-lease.pdf produces (quotes are verbatim). */
const SAMPLE = toViewFindings([
  rec({ risk_type: "payment_obligation", severity: "low", page: 1, quote: "Monthly rent is $1,850 and is due on the first day of each month." }),
  rec({ risk_type: "late_fee", page: 1, quote: "A late fee of $75 plus interest at 18% per year applies if rent is more than five days past due." }),
  rec({ risk_type: "fee_trap", page: 1, quote: "Tenant shall pay a returned-payment charge of $40 for every check that is not honored." }),
  rec({ risk_type: "deposit_forfeiture", page: 2, quote: "Tenant will pay a security deposit of $2,500 before move-in." }),
  rec({ risk_type: "auto_renewal", severity: "high", page: 2, quote: "This lease renews automatically for successive one-year terms unless Tenant gives 60 days written notice of non-renewal before the end of the term." }),
  rec({ risk_type: "early_termination", severity: "high", page: 2, quote: "Tenant may terminate early only by paying an early termination fee equal to two months rent." }),
  rec({ risk_type: "liability_shift", page: 3, quote: "Tenant shall be responsible for all repairs to appliances and plumbing fixtures, at Tenant's sole expense." }),
]);

describe("scenario lab (deterministic)", () => {
  const facts = factsFrom(SAMPLE);

  it("reads the contract facts each scenario needs, with their sources", () => {
    assert.equal(facts.monthlyRent?.amount, 1850);
    assert.equal(facts.termination?.monthsOfRent, 2);
    assert.equal(facts.termination?.remainingRent, "unstated");
    assert.equal(facts.lateFee?.flat, 75);
    assert.equal(facts.lateFee?.graceDays, 5);
    assert.equal(facts.interest?.annualPercent, 18);
    assert.equal(facts.returnedPayment?.amount, 40);
    assert.equal(facts.renewal?.noticeDays, 60);
    assert.equal(facts.renewal?.termMonths, 12);
    for (const id of ["termination", "late", "returned", "renewal"] as const) assert.ok(scenarioAvailable(facts, id));
  });

  it("early termination: two months' rent = $3,700, calculated, and remaining rent is not added", () => {
    const r = earlyTermination(facts, { monthsRemaining: 6 });
    assert.equal(r.headline?.amount, 3700);
    assert.equal(r.headline?.basis, "calculated");
    assert.equal(r.headline?.work, "2 × $1,850");
    assert.equal(r.notIncluded[0]?.amount, 11100);
    assert.ok(r.limitations.some((l) => /does not say whether rent/.test(l)));
  });

  it("early termination adds remaining rent only when the clause says so", () => {
    const f = factsFrom(toViewFindings([
      rec({ risk_type: "payment_obligation", page: 1, quote: "Monthly rent is $1,000 per month." }),
      rec({ risk_type: "early_termination", page: 1, quote: "Tenant must pay a $500 fee in addition to all remaining rent due under the lease." }),
    ]));
    const r = earlyTermination(f, { monthsRemaining: 3 });
    assert.equal(f.termination?.remainingRent, "added");
    assert.equal(r.headline?.amount, 3500);
  });

  it("late payment respects the quoted grace period and computes simple interest", () => {
    const early = latePayment(facts, { daysLate: 3 });
    assert.equal(early.headline?.amount, 0);
    const late = latePayment(facts, { daysLate: 10 });
    const interest = 1850 * 0.18 * (10 / 365);
    assert.ok(Math.abs((late.headline?.amount ?? 0) - (75 + interest)) < 0.001);
    assert.ok(late.assumptions.some((a) => /simple interest/.test(a)));
  });

  it("user-entered rent is labelled as input, not quoted", () => {
    const r = earlyTermination(facts, { rent: 2000, monthsRemaining: 0 });
    assert.equal(r.lines[0].basis, "input");
    assert.equal(r.headline?.amount, 4000);
  });

  it("returned payment multiplies the quoted per-payment charge", () => {
    assert.equal(returnedPayment(facts, { count: 1 }).headline?.basis, "quoted");
    assert.equal(returnedPayment(facts, { count: 3 }).headline?.amount, 120);
  });

  it("missed renewal: deadline from the term end, commitment from rent", () => {
    const r = missedRenewal(facts, { termEnd: "2027-08-31" });
    assert.equal(r.headline?.amount, 22200);
    assert.ok(r.lines.some((l) => l.label === "Last day to give notice" && l.text === "July 2, 2027"));
  });

  it("reports a limitation instead of guessing when the clause is missing", () => {
    const none = factsFrom([]);
    const r = earlyTermination(none, { monthsRemaining: 2 });
    assert.equal(r.available, false);
    assert.equal(r.headline, null);
    assert.ok(r.limitations.length > 0);
  });
});

const SAMPLE_FACTS = factsFrom(SAMPLE);

describe("scenario lab: rates and late move-out", () => {
  // Verbatim from a student-housing agreement: a per-hour charge for vacating late, not a late-payment fee.
  const MOVE_OUT_QUOTE = "STUDENTS vacating after 12:00 Noon on Saturday, June 12, 2027, will be assessed a late charge of $32 per hour.";
  const moveOut = toViewFindings([rec({ risk_type: "late_fee", page: 3, quote: MOVE_OUT_QUOTE })]);
  const facts = factsFrom(moveOut);

  it("reads a per-hour move-out charge as a rate, not as a flat late-payment fee", () => {
    assert.deepEqual(facts.lateMoveOut?.rate, { amount: 32, per: "hour" });
    assert.equal(facts.lateMoveOut?.flat, undefined);
    assert.equal(facts.lateMoveOut?.deadline, "12:00 Noon on Saturday, June 12, 2027");
    assert.equal(facts.lateFee, undefined);
    assert.equal(scenarioAvailable(facts, "late"), false);
    assert.equal(scenarioAvailable(facts, "moveout"), true);
    assert.equal(scenarioAvailable(SAMPLE_FACTS, "moveout"), false);
  });

  it("late move-out multiplies the hourly rate by the hours entered", () => {
    const r = lateMoveOut(facts, { late: 5 });
    assert.equal(r.headline?.amount, 160);
    assert.equal(r.headline?.basis, "calculated");
    assert.equal(r.headline?.work, "5 × $32");
    assert.ok(r.lines.some((l) => l.label === "Move-out deadline in the clause" && l.basis === "quoted"));
    assert.ok(r.assumptions.some((a) => /part of an hour/.test(a)));
    assert.ok(r.limitations.some((l) => /no maximum/.test(l)));
    assert.equal(lateMoveOut(facts, { late: 0 }).headline?.amount, 0);
  });

  it("reads holdover charges that never say 'late'", () => {
    const f = factsFrom(toViewFindings([rec({ risk_type: "fee_trap", page: 1, quote: "Tenant remaining in possession after the lease ends shall pay $100 per day." })]));
    assert.deepEqual(f.lateMoveOut?.rate, { amount: 100, per: "day" });
    assert.equal(lateMoveOut(f, { late: 3 }).headline?.amount, 300);
  });

  it("late payment uses per-day and per-hour rates in their own unit", () => {
    const daily = factsFrom(toViewFindings([rec({ risk_type: "late_fee", page: 1, quote: "If rent is not received by the 5th, a late charge of $10 per day applies." })]));
    assert.deepEqual(daily.lateFee?.rate, { amount: 10, per: "day" });
    assert.equal(daily.lateFee?.flat, undefined);
    assert.equal(latePayment(daily, { daysLate: 8 }).headline?.amount, 80);

    const hourly = factsFrom(toViewFindings([rec({ risk_type: "late_fee", page: 1, quote: "Payments received late incur a late charge of $2 per hour." })]));
    assert.deepEqual(hourly.lateFee?.rate, { amount: 2, per: "hour" });
    const r = latePayment(hourly, { daysLate: 2 });
    assert.equal(r.headline?.amount, 96);
    assert.ok(r.assumptions.some((a) => /24 hours/.test(a)));
  });

  it("guidance and the financial statement treat it as a move-out charge", () => {
    const g = guidanceFor(moveOut[0], moveOut);
    assert.ok(g.obligations.includes("Move out by 12:00 Noon on Saturday, June 12, 2027."));
    assert.ok(!g.obligations.some((o) => /due date/.test(o)));
    const row = buildStatement(moveOut).flatMap((s) => s.rows)[0];
    assert.equal(row.label, "Late move-out charge");
    assert.equal(row.frequency, "hourly");
  });
});

describe("finances statement", () => {
  const sections = buildStatement(SAMPLE);
  const by = (c: string) => sections.find((s) => s.category === c)!;

  it("puts each quoted amount in one category", () => {
    assert.deepEqual(by("recurring").rows.map((r) => r.amountText), ["$1,850"]);
    assert.deepEqual(by("deposit").rows.map((r) => r.amountText), ["$2,500"]);
    assert.deepEqual(by("interest").rows.map((r) => r.amountText), ["18%/yr"]);
    assert.deepEqual(by("conditional").rows.map((r) => r.amountText).sort(), ["$3,700", "$40", "$75"].sort());
  });

  it("marks the two-months-rent fee as calculated, with its working", () => {
    const row = by("conditional").rows.find((r) => r.amountText === "$3,700")!;
    assert.equal(row.basis, "calculated");
    assert.match(row.work ?? "", /2 × \$1,850/);
  });

  it("never totals conditional penalties, and shows no 'total' of a single amount", () => {
    assert.equal(by("conditional").total, null);
    assert.match(by("conditional").noTotal ?? "", /Not totaled/);
    assert.equal(by("recurring").total, null);
    assert.equal(by("recurring").noTotal, null);
  });

  it("reads each amount's schedule from its own words, not the whole sentence", () => {
    // "18% per year" must not make the $75 late fee a yearly charge.
    const late = by("conditional").rows.find((r) => r.amountText === "$75")!;
    assert.equal(late.frequency, "per_occurrence");
    assert.equal(by("conditional").rows.find((r) => r.amountText === "$3,700")!.frequency, "on_event");
  });

  it("totals distinct quoted monthly amounts as a calculated sum", () => {
    const s = buildStatement(toViewFindings([
      rec({ risk_type: "payment_obligation", page: 1, quote: "Monthly rent is $900 per month." }),
      rec({ risk_type: "payment_obligation", page: 2, quote: "Parking costs $75 per month." }),
    ])).find((x) => x.category === "recurring")!;
    assert.equal(s.total?.amount, 975);
    assert.equal(s.total?.basis, "calculated");
    assert.match(s.total?.work ?? "", /\$900 \+ \$75/);
  });

  it("lists clauses that can cost money without a stated amount", () => {
    assert.ok(by("unknown").rows.some((r) => r.label === "Liability" && r.amountText === "Not stated"));
  });

  it("refuses to total equal amounts that may be the same payment", () => {
    const dup = buildStatement(toViewFindings([
      rec({ risk_type: "payment_obligation", page: 1, quote: "Monthly rent is $900 per month." }),
      rec({ risk_type: "payment_obligation", page: 4, quote: "Tenant agrees to pay rent of $900 per month." }),
    ]));
    const s = dup.find((x) => x.category === "recurring")!;
    assert.equal(s.total, null);
    assert.match(s.noTotal ?? "", /same amount/);
  });

  // Wording from a filled-in Florida student-housing lease form (values put back into their blanks).
  const FORM_LEASE = toViewFindings([
    rec({ risk_type: "payment_obligation", page: 1, quote: "Your rent for the term is $ 12600.00 ." }),
    rec({ risk_type: "payment_obligation", page: 1, quote: "Your total amount due is payable in advance and without demand in 12 installments of $ 1050.00 each." }),
    rec({ risk_type: "early_termination", page: 1, quote: "You shall be liable to us for liquidated damages in the sum of $ 1050.00 (equal to one (1) month’s rent) if we give you the advanced written notice required by Fla. Stat. § 83.575(2)." }),
    rec({ risk_type: "fee_trap", page: 33, quote: "If a card is not returned or is returned damaged when you move out, there will be a $ 50.00 deduction from the security deposit." }),
    rec({ risk_type: "fee_trap", page: 36, quote: "Monthly Pet Rent: $35.00 per pet." }),
    rec({ risk_type: "fee_trap", page: 36, quote: "One-time Pet Fee: $300.00 per pet." }),
    rec({ risk_type: "fee_trap", page: 36, quote: "Reserved Parking Monthly Rent: $40.00" }),
  ]);

  it("reads rent paid in 12 installments as monthly rent when it matches the rent for the term", () => {
    const rows = buildStatement(FORM_LEASE).find((x) => x.category === "recurring")!.rows;
    assert.deepEqual(rows.map((r) => [r.label, r.amountText, r.frequency]), [["Monthly rent", "$1050.00", "monthly"]]);
    assert.equal(factsFrom(FORM_LEASE).monthlyRent?.amount, 1050);
  });

  it("calls a penalty sized like a month's rent liquidated damages, not rent", () => {
    const row = buildStatement(FORM_LEASE).flatMap((s) => s.rows).find((r) => r.amountText === "$1050.00" && r.category === "conditional")!;
    assert.equal(row.label, "Liquidated damages");
  });

  it("keeps optional charges and deposit deductions out of fixed costs and deposits", () => {
    const sections = buildStatement(FORM_LEASE);
    const conditional = sections.find((x) => x.category === "conditional")!.rows.map((r) => `${r.label} ${r.amountText}`);
    for (const item of ["Deduction from deposit $50.00", "Pet rent $35.00", "One-time pet fee $300.00", "Parking $40.00"]) {
      assert.ok(conditional.includes(item), `${item} in ${conditional.join(", ")}`);
    }
    assert.equal(sections.find((x) => x.category === "deposit")!.rows.length, 0);
  });

  it("does not call installments rent without a rent link", () => {
    const rows = buildStatement(toViewFindings([
      rec({ risk_type: "payment_obligation", page: 1, quote: "The balance is payable in 12 installments of $250.00 each." }),
    ])).find((x) => x.category === "recurring")!.rows;
    assert.deepEqual(rows.map((r) => [r.label, r.frequency]), [["Monthly installment", "monthly"]]);
  });
});

describe("contract review guidance", () => {
  it("auto-renewal impact uses calculated figures with working, and links to Timeline", () => {
    const f = SAMPLE.find((x) => x.risk_type === "auto_renewal")!;
    const g = guidanceFor(f, SAMPLE);
    const calc = g.financial.find((i) => i.basis === "calculated");
    assert.match(calc?.text ?? "", /\$22,200/);
    assert.match(calc?.work ?? "", /12 × \$1,850/);
    assert.ok(g.links.includes("timeline"));
    assert.ok(g.uncertainties.some((u) => /calendar or business days/.test(u)));
  });
});

describe("analysis progress from real events", () => {
  const ev = (seq: number, agent: ScanEvent["agent"], type: ScanEvent["type"], message: string, data?: ScanEvent["data"]): ScanEvent => ({ scanId: "s", ts: 1000 + seq * 100, seq, agent, type, message, data });

  it("moves through the four stages only as events arrive", () => {
    let p = initialProgress();
    p = reduceProgress(p, [ev(1, "intake", "start", "Received a.pdf"), ev(2, "parser", "start", "Opening")]);
    assert.equal(p.stages.read.status, "active");
    assert.equal(p.stages.identify.status, "pending");
    p = reduceProgress(p, [ev(3, "parser", "finish", "Read 3 pages", { pageCount: 3 }), ev(4, "extractor", "start", "Searching")]);
    assert.equal(p.stages.read.status, "done");
    assert.equal(p.stages.identify.status, "active");
    assert.equal(p.pageCount, 3);
    p = reduceProgress(p, [ev(5, "validator", "start", "Checking"), ev(6, "extractor", "progress", "Re-quoting 1 refused quote")]);
    assert.equal(p.stages.verify.status, "active", "re-quote belongs to verification");
    p = reduceProgress(p, [ev(7, "validator", "finish", "Kept 9", { kept: 9, dropped: 1, keptPages: [1, 2] })]);
    assert.deepEqual(p.verified, { kept: 9, dropped: 1, pages: [1, 2] });
    assert.equal(p.done, false, "verified quotes are not final results");
    p = reduceProgress(p, [ev(8, "ranker", "start", "Handoff"), ev(9, "ranker", "finish", "Ranked", { scanDone: true, findings: 9 })]);
    assert.equal(p.done, true);
    assert.ok(Object.values(p.stages).every((s) => s.status === "done"));
  });

  it("ignores replayed events and marks failures on the active stage", () => {
    let p = reduceProgress(initialProgress(), [ev(1, "intake", "start", "x"), ev(2, "parser", "start", "y")]);
    p = reduceProgress(p, [ev(2, "parser", "start", "y"), ev(3, "parser", "error", "PDF produced no extractable text", { scanFailed: true })]);
    assert.equal(p.failed, true);
    assert.equal(p.stages.read.status, "failed");
    assert.equal(p.seq, 3);
  });
});

describe("PDF highlight matching", () => {
  // pdf.js splits lines into items; the server joins them with spaces and collapses spacing.
  const items = [
    { str: "6. A U T O - R E N E W A L" },
    { str: "This lease renews automatically for successive one-year" },
    { str: "terms unless Tenant gives 60 days written notice of non-" },
    { str: "renewal before the end of the term." },
  ];
  const sk = buildSkeleton(items);

  it("maps a verified quote back to item character ranges across line breaks", () => {
    const r = locateQuote(sk, "This lease renews automatically for successive one-year terms unless Tenant gives 60 days written notice of non- renewal before the end of the term.");
    assert.ok(r);
    assert.deepEqual(r!.map((x) => x.item), [1, 2, 3]);
    assert.equal(r![0].start, 0);
    assert.equal(r![2].end, items[3].str.length);
  });

  it("matches letter-spaced headings and typographic dashes", () => {
    assert.ok(locateQuote(sk, "AUTO‑RENEWAL"));
  });

  it("returns null instead of guessing when the quote is not on the page", () => {
    assert.equal(locateQuote(sk, "Tenant shall pay a cleaning fee of $300."), null);
  });

  it("finds every occurrence for document search", () => {
    assert.equal(locateAll(sk, "renew").length, 3);
  });

  it("locates redacted values on the page, even when pdf.js splits them across items", () => {
    const page = [
      { str: "100 Example Street Springfield, FL 32000" },
      { str: "(555)" },
      { str: " " },
      { str: "201-7788" },
      { str: "Quiet Hours 10:00pm-8:00am. Rent is $1,050.00 per month." },
    ];
    const marks = locateSensitive(page);
    assert.equal(marks.length, 1);
    assert.equal(marks[0].kind, "phone");
    assert.deepEqual(marks[0].ranges, [
      { item: 1, start: 0, end: 5 },
      { item: 3, start: 0, end: 8 },
    ]);
  });

  it("still finds phones when pdf.js splits the area-code parentheses into their own items", () => {
    const page = [
      { str: "Call (" },
      { str: "239" },
      { str: ") " },
      { str: "555-0199" },
      { str: " or " },
      { str: "jane.doe" },
      { str: "@" },
      { str: "fgcu.edu" },
      { str: ". SSN " },
      { str: "123" },
      { str: "-" },
      { str: "45" },
      { str: "-" },
      { str: "6789" },
      { str: "." },
    ];
    const marks = locateSensitive(page);
    assert.deepEqual(
      marks.map((m) => m.kind),
      ["phone", "email", "ssn"]
    );
  });

  it("covers nothing on a page with no sensitive values", () => {
    assert.deepEqual(locateSensitive(items), []);
  });

  it("does not glue an email into the next line when pdf.js geometry is present", () => {
    const page = [
      { str: "jane.doe@example.test", transform: [12, 0, 0, 12, 72, 652], width: 200 },
      { str: "Property manager phone: (239) 555-0199", transform: [12, 0, 0, 12, 82, 638], width: 220 },
    ];
    const marks = locateSensitive(page);
    assert.deepEqual(
      marks.map((m) => m.kind),
      ["email", "phone"]
    );
    assert.deepEqual(marks[0].ranges, [{ item: 0, start: 0, end: 21 }]);
    assert.deepEqual(marks[1].ranges, [{ item: 1, start: 24, end: 38 }]);
  });
});

describe("compare contracts", () => {
  const page = (n: number, text: string): DocumentPage => ({ page: n, text });
  const base = {
    name: "A.pdf",
    unreadablePages: [],
    findings: [
      rec({ risk_type: "late_fee", page: 1, quote: "A late fee of $75 applies if rent is more than five days past due." }),
      rec({ risk_type: "auto_renewal", severity: "high", page: 2, quote: "This lease renews automatically unless Tenant gives 60 days written notice." }),
      rec({ risk_type: "fee_trap", page: 2, quote: "Tenant shall pay a pet fee of $300 at move-in." }),
      rec({ risk_type: "mandatory_arbitration", page: 3, quote: "Any dispute will be resolved by binding arbitration." }),
    ],
    pages: [
      page(1, "A late fee of $75 applies if rent is more than five days past due."),
      page(2, "This lease renews automatically unless Tenant gives 60 days written notice. Tenant shall pay a pet fee of $300 at move-in."),
      page(3, "Any dispute will be resolved by binding arbitration."),
    ],
  };
  const other = {
    name: "B.pdf",
    unreadablePages: [],
    findings: [
      rec({ risk_type: "late_fee", page: 1, quote: "A late fee of $100 applies if rent is more than three days past due." }),
      rec({ risk_type: "auto_renewal", severity: "high", page: 2, quote: "This lease renews automatically unless Tenant gives 60 days written notice." }),
      rec({ risk_type: "fee_trap", page: 2, quote: "Tenant shall pay a parking fee of $50 per month." }),
    ],
    pages: [
      page(1, "A late fee of $100 applies if rent is more than three days past due."),
      page(2, "This lease renews automatically unless Tenant gives 60 days written notice. Tenant shall pay a parking fee of $50 per month."),
      // The arbitration clause is still there; FinePrint just did not flag it in B.
      page(3, "Any dispute will be resolved by binding arbitration in the county."),
    ],
  };
  const cmp = compareDocuments(base, other);

  it("reports changed amounts from verified quotes, with a word diff", () => {
    const late = cmp.changes.find((c) => c.title === "Late fee")!;
    assert.equal(late.kind, "changed");
    assert.equal(late.category, "Financial amounts");
    assert.match(late.summary, /\$75.*becomes.*\$100/);
    assert.ok(late.diff!.some((d) => d.op === "del" && /\$75/.test(d.text)));
    assert.ok(late.diff!.some((d) => d.op === "ins" && /\$100/.test(d.text)));
  });

  it("does not report identical clauses", () => {
    assert.ok(!cmp.changes.some((c) => c.title === "Auto-renewal"));
    assert.ok(cmp.unchanged >= 1);
  });

  it("does not call a clause removed when it is still in the other document's text", () => {
    const arb = cmp.changes.find((c) => c.title === "Arbitration");
    assert.ok(!arb || arb.kind === "flag_differs");
    assert.ok(!cmp.changes.some((c) => c.kind === "only_base" && c.title === "Arbitration"));
  });

  it("labels text-search misses as leads to verify, not proof", () => {
    const pet = cmp.changes.find((c) => c.kind === "only_base")!;
    assert.match(pet.base.text ?? "", /pet fee/);
    assert.match(pet.summary, /No matching clause was found.*Check the document/);
    assert.ok(cmp.changes.some((c) => c.kind === "only_other" && /parking/.test(c.other.text ?? "")));
  });

  it("similarity ignores numbers; wordDiff keeps every word", () => {
    assert.ok(similarity("late fee of $75", "late fee of $100") > 0.9);
    const d = wordDiff("pay $75 now", "pay $100 now");
    assert.equal(d.map((p) => p.text).join("").replace(/\$75/, ""), "pay $100 now");
  });
});
