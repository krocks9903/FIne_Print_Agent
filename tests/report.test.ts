import { describe, it } from "node:test";
import assert from "node:assert/strict";
import type { DocumentPage, FindingRecord, ScanDetail } from "@fineprint/shared";
import { buildStatement } from "../apps/web/src/lib/finances.ts";
import { toViewFindings } from "../apps/web/src/lib/findings.ts";
import { DocText, favorableTerms, responsibilities, restrictions, detectRoles } from "../apps/web/src/lib/report/docText.ts";
import { buildReport, type Block, type ReportModel } from "../apps/web/src/lib/report/model.ts";
import { loadReportFonts, renderReport } from "../apps/web/src/lib/report/render.ts";
import { factsFrom } from "../apps/web/src/lib/scenarios.ts";
import { FICTIONAL_LEASE_PAGES, fictionalLeaseDetail } from "./fixtures/report/fictional-lease.ts";

const NOW = Date.parse("2026-11-28T12:00:00Z");
const squash = (s: string) => s.replace(/\s+/g, " ").trim();
const blocks = (m: ReportModel, id: string) => m.sections.find((s) => s.id === id)?.blocks ?? [];
const find = <K extends Block["kind"]>(bs: Block[], kind: K) => bs.filter((b): b is Extract<Block, { kind: K }> => b.kind === kind);

let n = 0;
function rec(p: Partial<FindingRecord> & Pick<FindingRecord, "risk_type" | "quote" | "page">): FindingRecord {
  return { id: `r${++n}`, scan_id: "s", severity: "medium", plain_english: "x", grounded: true, ...p };
}
function detail(findings: FindingRecord[], pages: DocumentPage[], name = "contract.pdf"): ScanDetail {
  return {
    scan: { id: "s", document_id: "d", status: "done", model: "m", prompt_version: "v", created_at: "2026-11-28T12:00:00.000Z", content_sha256: "0" } as ScanDetail["scan"],
    document: { id: "d", original_filename: name } as ScanDetail["document"],
    findings,
    pages,
    page_count: pages.length,
  };
}

describe("PDF report model: the fictional lease behind the reference report", () => {
  const m = buildReport(fictionalLeaseDetail(), { now: NOW });

  it("names the document, its parties and its kind", () => {
    assert.equal(m.subtitle, "Residential lease / Example Property Company / Sample Resident");
    assert.equal(m.headerLabel, "CONTRACT INTELLIGENCE / RESIDENTIAL LEASE");
    assert.deepEqual(m.sections.map((s) => s.id), ["brief", "finances", "timeline", "decisions", "evidence"]);
  });

  it("reproduces the reference's headline figures, each with its arithmetic", () => {
    const hero = find(blocks(m, "brief"), "hero")[0];
    assert.equal(hero.label, "SCHEDULED FIXED-TERM COST");
    assert.equal(hero.value, "$22,350");
    assert.match(hero.note, /12 × \$1,850 \+ \$150/);
    assert.match(hero.note, /Excludes refundable deposits/);
    assert.deepEqual(hero.side, { value: "12 months", label: "Jan 1, 2027 – Dec 31, 2027" });
    const stats = find(blocks(m, "brief"), "stats")[0].items;
    assert.deepEqual(stats.map((s) => s.value), ["$1,850", "$3,000", "$2,500"]);
    assert.match(stats[0].note, /\$1,750 \+ \$65 \+ \$35/);
    assert.match(stats[1].note, /\$150 \+ \$1,000 \+ \$1,850/);
  });

  it("separates fixed payments from the refundable deposit and conditional charges", () => {
    const table = find(blocks(m, "finances"), "table")[0];
    assert.deepEqual(table.rows.map((r) => [r[0], r[1], r[2]]), [
      ["Monthly rent", "Monthly", "$1,750"],
      ["Mandatory internet charge", "Monthly", "$65"],
      ["Mandatory trash charge", "Monthly", "$35"],
      ["Non-refundable administration fee", "Once", "$150"],
    ]);
    assert.equal(find(blocks(m, "finances"), "total")[0].value, "$22,350");
    const other = find(blocks(m, "finances"), "lines")[0].items;
    assert.ok(other.some((l) => l.label === "Security deposit" && l.value === "$1,000" && /^Refundable deposit/.test(l.note)));
    assert.ok(other.some((l) => l.value === "$2,500" && /^Conditional/.test(l.note)));
    assert.ok(other.some((l) => l.label === "Usage-based charges" && l.value === "Unknown"));
    assert.ok(!other.some((l) => l.label === "Deposit" && l.value === "Unknown"), "a quoted deposit is not listed as unknown");
  });

  it("places the dates the reference shows, calculated from the quoted terms", () => {
    const tl = find(blocks(m, "timeline"), "timeline")[0].items;
    const when = (title: RegExp) => tl.find((t) => title.test(t.title))?.when;
    assert.equal(tl[0].when, "At signing");
    assert.equal(when(/First monthly payment/), "Jan 01, 2027");
    assert.equal(when(/First possible late fee/), "Jan 07, 2027");
    assert.equal(when(/Give notice at least 60 calendar days/), "Nov 01, 2027");
    assert.equal(when(/Fixed term ends/), "Dec 31, 2027");
  });

  it("finds responsibilities, favorable terms, restrictions and the missing addendum", () => {
    const cols = find(blocks(m, "timeline"), "columns")[0].cols;
    assert.deepEqual(cols.map((c) => c.title), ["Customer", "Provider"]);
    assert.ok(cols[1].items.some((i) => /Provider pays sewer charges/.test(i.text)));
    assert.ok(!cols[1].items.some((i) => /Notices must be delivered/.test(i.text)), "the provider is not the one who delivers notices");
    const dec = blocks(m, "decisions");
    const quoted = find(dec, "quoteList").flatMap((b) => b.items.map((i) => i.text));
    assert.ok(quoted.includes("Base rent will not increase during the initial term."));
    assert.ok(quoted.includes("Pets and subletting require the provider's prior written approval."));
    assert.ok(quoted.includes("Guests may not stay more than 14 consecutive days without written consent."));
    const gaps = find(dec, "numbered")[0].items;
    assert.match(gaps[0].text, /^Addendum A is referenced but not included/);
    assert.equal(gaps[0].cite, "p.2 / 2.5");
    const priorities = find(blocks(m, "brief"), "priorities")[0].items;
    assert.deepEqual(priorities.map((p) => p.tag), ["HIGH", "HIGH", "REVIEW"]);
  });

  it("cites page and clause for every finding in the evidence register", () => {
    const ev = find(blocks(m, "evidence"), "evidence")[0].items;
    assert.equal(ev.length, 5);
    assert.deepEqual(ev.slice(0, 2).map((e) => e.cite), ["p.2 / 2.1", "p.2 / 2.2"]);
    assert.ok(ev.every((e) => e.note.startsWith("AI-generated explanation:")));
    const tail = find(blocks(m, "evidence"), "text").map((t) => t.text).join(" ");
    assert.match(tail, /does not constitute legal advice/);
  });
});

describe("PDF report model: nothing is invented", () => {
  const m = buildReport(fictionalLeaseDetail(), { now: NOW });
  const source = squash(FICTIONAL_LEASE_PAGES.map((p) => p.text).join(" "));

  it("every quoted sentence appears word for word in the document", () => {
    const quotes = m.sections.flatMap((s) =>
      s.blocks.flatMap((b) =>
        b.kind === "quoteList" ? b.items.map((i) => i.text) : b.kind === "evidence" ? b.items.map((i) => i.quote) : b.kind === "columns" ? b.cols.flatMap((c) => c.items.map((i) => i.text)) : []
      )
    );
    assert.ok(quotes.length >= 10);
    for (const q of quotes) assert.ok(source.includes(squash(q)), `not in the document: ${q}`);
  });

  it("every amount in the payment table appears in the document", () => {
    for (const row of find(blocks(m, "finances"), "table")[0].rows) assert.ok(source.includes(row[2]), row[2]);
  });

  it("every citation points at a page of the document", () => {
    const cites = m.sections.flatMap((s) => s.blocks.flatMap((b) => ("items" in b ? (b.items as Array<{ cite?: string }>).map((i) => i.cite ?? "") : [])));
    for (const c of cites.filter(Boolean)) for (const p of c.matchAll(/p\.(\d+)/g)) assert.ok(Number(p[1]) >= 1 && Number(p[1]) <= 2, c);
  });

  it("leaves out sections that have nothing to say", () => {
    const empty = buildReport(detail([], [], "blank.pdf"), { now: NOW });
    assert.deepEqual(empty.sections.map((s) => s.id), ["brief", "evidence"]);
    assert.equal(empty.sections[1].eyebrow, "ABOUT THIS ANALYSIS");
    const hero = find(blocks(empty, "brief"), "hero")[0];
    assert.match(hero.note, /not a guarantee/);
    for (const s of empty.sections) assert.ok(s.blocks.length > 0);
    const one = buildReport(detail([rec({ risk_type: "mandatory_arbitration", page: 1, quote: "Disputes are settled by binding arbitration." })], [{ page: 1, text: "Disputes are settled by binding arbitration." }]), { now: NOW });
    assert.ok(!one.sections.some((s) => s.id === "finances" || s.id === "timeline"));
  });
});

describe("PDF report rules on real contract wording", () => {
  it("reads each amount's kind and name from its own words", () => {
    const rows = buildStatement(toViewFindings([
      rec({ risk_type: "payment_obligation", page: 1, quote: "A refundable security deposit of $1,000 and a non-refundable administration fee of $150 are due at signing." }),
      rec({ risk_type: "payment_obligation", page: 1, quote: "A mandatory internet charge of $65 and a mandatory trash charge of $35 are due with rent on the first calendar day of each month." }),
      rec({ risk_type: "late_fee", page: 1, quote: "A one-time late fee of $75 applies if a monthly payment remains unpaid after the fifth calendar day following its due date." }),
    ])).flatMap((s) => s.rows);
    const row = (amount: string) => rows.find((r) => r.amountText === amount)!;
    assert.equal(row("$1,000").category, "deposit");
    assert.equal(row("$150").category, "nonrefundable");
    assert.deepEqual([row("$65").frequency, row("$35").frequency], ["monthly", "monthly"]);
    assert.equal(row("$35").label, "Mandatory trash charge");
    assert.equal(row("$75").frequency, "one_time", "'a monthly payment' is not the late fee's schedule");
  });

  it("does not treat a late cancellation charge as a late-payment fee", () => {
    const f = factsFrom(toViewFindings([rec({ risk_type: "fee_trap", page: 5, quote: "Late cancellation charge of $150 applies to requests received after August 1." })]));
    assert.equal(f.lateFee, undefined);
    const paid = factsFrom(toViewFindings([rec({ risk_type: "late_fee", page: 1, quote: "A one-time late fee of $75 applies if a monthly payment remains unpaid after the fifth calendar day following its due date." })]));
    assert.equal(paid.lateFee?.flat, 75);
    assert.equal(paid.lateFee?.graceDays, 5);
  });

  it("builds a filled-in lease form's headline from its installments and form-style dates", () => {
    // Values as the parser now reads them: typed-in amounts put back into the printed form's blanks.
    const pages: DocumentPage[] = [
      {
        page: 1,
        text:
          "3. TERM. The term of the Lease Contract begins on the 1st day of August , 2025 (year) , and ends at noon the 31st day of July , 2026 (year) . " +
          "You shall be liable to us for liquidated damages in the sum of $ 1050.00 (equal to one (1) month’s rent) if we give you the advanced written notice required by Fla. Stat. § 83.575(2). " +
          "4. RENT. Your rent for the term is $ 12600.00 . Under this Lease and in accordance with our policies, your total amount due is payable in advance and without demand in 12 installments of $ 1050.00 each.",
      },
      {
        page: 2,
        text:
          "ADDITIONAL FEE SHEET. Application Fee: $60.00. Reserved Parking Monthly Rent: $40.00. One-time Pet Fee: $300.00 per pet. Monthly Pet Rent: $35.00 per pet. " +
          "If a card is not returned or is returned damaged when you move out, there will be a $ 50.00 deduction from the security deposit.",
      },
    ];
    const findings = [
      rec({ risk_type: "early_termination", page: 1, quote: "You shall be liable to us for liquidated damages in the sum of $ 1050.00 (equal to one (1) month’s rent) if we give you the advanced written notice required by Fla. Stat. § 83.575(2)." }),
      rec({ risk_type: "payment_obligation", page: 1, quote: "Your total amount due is payable in advance and without demand in 12 installments of $ 1050.00 each." }),
    ];
    const m = buildReport(detail(findings, pages, "lease-form.pdf"), { now: NOW });
    const brief = blocks(m, "brief");
    const hero = find(brief, "hero")[0];
    assert.equal(hero.label, "SCHEDULED FIXED-TERM COST");
    assert.equal(hero.value, "$12,660");
    assert.match(hero.note, /12 × \$1,050 \+ \$60\.00/);
    const stats = find(brief, "stats")[0].items.map((s) => `${s.label}: ${s.value}`);
    assert.ok(stats.includes("Monthly fixed payment: $1,050"), stats.join(" | "));
    assert.ok(stats.includes("Cash through first due date: $1,110"), stats.join(" | "));
    assert.ok(stats.includes("Liquidated damages (if triggered): $1050.00"), stats.join(" | "));
    assert.ok(!stats.some((s) => /Rent \(if triggered\)/.test(s)));
  });

  it("keeps rights, negated refunds and the other side's limits out of the wrong lists", () => {
    const doc = new DocText([
      {
        page: 1,
        text:
          "The UNIVERSITY shall have the right to reassign the STUDENT to a different room. The STUDENT shall pay all charges by the due date. " +
          "It is not a refundable security deposit. STUDENT understands and agrees that UNIVERSITY shall not be held responsible for any lost mail. " +
          "The STUDENT shall not permit any other person to occupy the assigned space. The UNIVERSITY shall open the houses at 10:00 a.m.",
      },
    ]);
    const roles = detectRoles(doc)!;
    assert.deepEqual(roles, { you: "Student", other: "University" });
    const r = responsibilities(doc, roles);
    assert.ok(!r.other.some((s) => /right to reassign/.test(s.text)));
    assert.ok(r.you.some((s) => /shall pay all charges/.test(s.text)));
    assert.deepEqual(favorableTerms(doc, roles), []);
    assert.deepEqual(restrictions(doc, roles).map((s) => s.text), ["The STUDENT shall not permit any other person to occupy the assigned space."]);
  });
});

describe("PDF report rendering", async () => {
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const fonts = loadReportFonts("apps/web/assets/fonts");

  async function read(pdf: Buffer) {
    const doc = await pdfjs.getDocument({ data: new Uint8Array(pdf), disableFontFace: true, useSystemFonts: false }).promise;
    const pages: Array<{ text: string; items: Array<{ str: string; x: number; y: number; w: number }> }> = [];
    for (let p = 1; p <= doc.numPages; p++) {
      const tc = await (await doc.getPage(p)).getTextContent();
      const items = (tc.items as Array<{ str: string; transform: number[]; width: number }>).map((i) => ({ str: i.str, x: i.transform[4], y: 792 - i.transform[5], w: i.width }));
      pages.push({ text: items.map((i) => i.str).join(" "), items });
    }
    return { count: doc.numPages, pages, info: (await doc.getMetadata()).info as { Title?: string } };
  }

  function checkLayout(pages: Awaited<ReturnType<typeof read>>["pages"]) {
    pages.forEach((p, i) => {
      assert.ok(p.text.startsWith("FinePrint"), `page ${i + 1}: running header`);
      assert.ok(p.text.includes(`${String(i + 1).padStart(2, "0")} / ${String(pages.length).padStart(2, "0")}`), `page ${i + 1}: page number`);
      for (const it of p.items.filter((t) => t.str.trim())) {
        assert.ok(it.x >= 47 && it.x + it.w <= 565.5, `page ${i + 1}: "${it.str}" outside the margins`);
        if (it.y > 738) assert.match(it.str.trim(), /AI-assisted|\d\d \/ \d\d|Not legal advice/, `page ${i + 1}: body text in the footer`);
      }
    });
  }

  it("renders the fictional lease as a paginated PDF with selectable text", async () => {
    const pdf = await renderReport(buildReport(fictionalLeaseDetail(), { now: NOW }), fonts);
    assert.equal(pdf.subarray(0, 5).toString(), "%PDF-");
    const r = await read(pdf);
    assert.ok(r.count >= 5 && r.count <= 9, `pages: ${r.count}`);
    assert.equal(r.info.Title, "FinePrint report: FinePrint_Fictional_Lease_Test_Input.pdf");
    checkLayout(r.pages);
    const all = r.pages.map((p) => p.text).join(" ");
    for (const s of ["Know what you are agreeing to.", "Every dollar, accounted for.", "Your contract timeline.", "Before you sign.", "Trace every important claim.", "$22,350", "does not constitute legal advice"]) {
      assert.ok(all.includes(s), s);
    }
    // Every section opens a page, with its number.
    for (const [i, eyebrow] of ["EXECUTIVE BRIEF", "FINANCIAL EXPOSURE", "TIME & OBLIGATIONS", "DECISION SUPPORT", "EVIDENCE REGISTER"].entries()) {
      assert.ok(r.pages.some((p) => squash(p.text).includes(`0${i + 1} / ${eyebrow}`) && !squash(p.text).includes(`${eyebrow} (CONTINUED)`)), eyebrow);
    }
  });

  it("paginates a long contract: rows are never split, table headers repeat, long quotes continue", async () => {
    const text: string[] = [];
    const findings: FindingRecord[] = [];
    for (let i = 1; i <= 45; i++) {
      const s = `Service ${i} costs $${(100 + i).toLocaleString("en-US")} per month and is billed with the base fee.`;
      text.push(s);
      findings.push(rec({ risk_type: "payment_obligation", page: 1 + Math.floor(i / 10), quote: s, plain_english: `Service ${i} is billed monthly.` }));
    }
    const long = Array.from({ length: 70 }, (_, i) => `Clause part ${i + 1} sets out the customer's duties in detail.`).join(" ");
    findings.push(rec({ risk_type: "liability_shift", severity: "high", page: 6, quote: long }));
    const pages: DocumentPage[] = Array.from({ length: 6 }, (_, k) => ({ page: k + 1, text: k === 5 ? long : text.slice(k * 10, k * 10 + 10).join(" ") }));
    const r = await read(await renderReport(buildReport(detail(findings, pages, "long-service-agreement.pdf"), { now: NOW }), fonts));
    checkLayout(r.pages);
    const tablePages = r.pages.filter((p) => p.text.includes("Service 2 ") || /Service \d+ (?:fee|charge)|Monthly/.test(p.text));
    assert.ok(r.pages.filter((p) => p.items.some((i) => i.str === "Frequency")).length >= 2, "the table header repeats after a page break");
    assert.ok(tablePages.length >= 2);
    assert.ok(r.pages.some((p) => p.text.includes("(CONTINUED)")));
    const all = squash(r.pages.map((p) => p.text).join(" "));
    assert.ok(all.includes("Clause part 1 sets out") && all.includes("Clause part 70 sets out"), "the long quotation is complete across pages");
    for (let i = 1; i <= 45; i++) assert.ok(all.includes(`$${(100 + i).toLocaleString("en-US")}`), `amount for service ${i}`);
  });

  it("draws characters Lato lacks with the serif font instead of dropping them", async () => {
    const quote = "Tenant is: ✓ Required to buy renters insurance → see Section 4.";
    const d = detail([rec({ risk_type: "liability_shift", page: 1, quote })], [{ page: 1, text: quote }]);
    const r = await read(await renderReport(buildReport(d, { now: NOW }), fonts));
    assert.ok(r.pages.map((p) => p.text).join(" ").includes("✓ Required to buy renters insurance →"));
  });
});
