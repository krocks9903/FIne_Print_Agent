/**
 * The fictional lease behind FinePrint_Universal_Contract_Report_Reference.pdf, reconstructed for
 * tests. Clauses 1.2, 1.4, 2.1, 2.2 and 2.5 are the reference's own verbatim quotations; the other
 * clauses are written from what the reference says about them. The findings are what the analysis
 * pipeline returns for such a lease: quotes are exact substrings of the page text.
 */
import type { DocumentPage, FindingRecord, ScanDetail } from "@fineprint/shared";

export const FICTIONAL_LEASE_PAGES: DocumentPage[] = [
  {
    page: 1,
    text:
      "FICTIONAL RESIDENTIAL LEASE AGREEMENT (TEST INPUT) 1. PARTIES, TERM AND PAYMENTS " +
      "1.1 This residential lease agreement is between Example Property Company (Provider) and Sample Resident (Customer) for Unit 12 at 100 Example Street. " +
      "The initial term begins on January 1, 2027 and ends on December 31, 2027. " +
      "1.2 Monthly base rent is $1,750. A mandatory internet charge of $65 and a mandatory trash charge of $35 are due with rent on the first calendar day of each month. " +
      "1.3 A refundable security deposit of $1,000 and a non-refundable administration fee of $150 are due at signing. " +
      "1.4 A one-time late fee of $75 applies if a monthly payment remains unpaid after the fifth calendar day following its due date. " +
      "1.5 Customer pays electricity and water directly to the utility providers. Customer must report damage to the provider promptly. Provider pays sewer charges and performs ordinary structural repairs.",
  },
  {
    page: 2,
    text:
      "2. RENEWAL, TERMINATION AND RULES " +
      "2.1 This agreement renews month-to-month unless either party gives written notice at least 60 calendar days before the initial term ends. " +
      "2.2 If the provider approves an early termination request, the customer owes a $2,500 termination fee plus accrued unpaid charges. No future rent is due after the approved termination date. " +
      "2.3 At the end of the term, the customer must return all keys and provide a forwarding address. The security deposit is refundable, less permitted deductions for unpaid charges and damage beyond normal wear. " +
      "2.4 Pets and subletting require the provider's prior written approval. Guests may not stay more than 14 consecutive days without written consent. " +
      "2.5 Notices must be delivered by certified mail to the provider at the notice address stated in the signature schedule. Community rules in Addendum A are incorporated into this agreement. " +
      "2.6 Base rent will not increase during the initial term.",
  },
];

let n = 0;
const f = (p: Omit<FindingRecord, "id" | "scan_id" | "grounded">): FindingRecord => ({ id: `lease-f${++n}`, scan_id: "lease-scan", grounded: true, ...p });

export const FICTIONAL_LEASE_FINDINGS: FindingRecord[] = [
  f({
    risk_type: "auto_renewal",
    severity: "high",
    page: 2,
    quote: "This agreement renews month-to-month unless either party gives written notice at least 60 calendar days before the initial term ends.",
    plain_english: "The lease continues month to month unless written notice arrives at least 60 calendar days before the initial term ends.",
  }),
  f({
    risk_type: "early_termination",
    severity: "high",
    page: 2,
    quote: "If the provider approves an early termination request, the customer owes a $2,500 termination fee plus accrued unpaid charges. No future rent is due after the approved termination date.",
    plain_english: "Leaving early, if approved, costs a $2,500 fee plus any charges still unpaid.",
  }),
  f({
    risk_type: "late_fee",
    severity: "medium",
    page: 1,
    quote: "A one-time late fee of $75 applies if a monthly payment remains unpaid after the fifth calendar day following its due date.",
    plain_english: "A $75 late fee applies once a payment is more than five days overdue.",
  }),
  f({
    risk_type: "payment_obligation",
    severity: "low",
    page: 1,
    quote: "Monthly base rent is $1,750. A mandatory internet charge of $65 and a mandatory trash charge of $35 are due with rent on the first calendar day of each month.",
    plain_english: "Each month you owe $1,750 rent plus mandatory internet ($65) and trash ($35) charges.",
  }),
  f({
    risk_type: "deposit_forfeiture",
    severity: "medium",
    page: 2,
    quote: "The security deposit is refundable, less permitted deductions for unpaid charges and damage beyond normal wear.",
    plain_english: "Part of the deposit can be kept for unpaid charges or damage beyond normal wear.",
  }),
];

export function fictionalLeaseDetail(): ScanDetail {
  return {
    scan: {
      id: "lease-scan",
      document_id: "lease-doc",
      status: "done",
      model: "test-model",
      prompt_version: "m4.v3",
      created_at: "2026-11-28T12:00:00.000Z",
      content_sha256: "0".repeat(64),
    } as ScanDetail["scan"],
    document: { id: "lease-doc", original_filename: "FinePrint_Fictional_Lease_Test_Input.pdf" } as ScanDetail["document"],
    findings: FICTIONAL_LEASE_FINDINGS,
    pages: FICTIONAL_LEASE_PAGES,
    page_count: 2,
    unreadable_pages: [],
  };
}
