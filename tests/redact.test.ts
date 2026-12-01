import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  findSensitiveSpans,
  redactDocumentPages,
  redactFindingFields,
  redactSensitiveText,
} from "@fineprint/shared";

describe("redactSensitiveText", () => {
  it("redacts SSNs, emails, and phones", () => {
    const raw =
      "Tenant SSN 123-45-6789, email jane.doe@fgcu.edu, call (239) 555-0199.";
    const { text, redacted, hits } = redactSensitiveText(raw);
    assert.ok(redacted >= 3);
    assert.match(text, /\[REDACTED_SSN\]/);
    assert.match(text, /\[REDACTED_EMAIL\]/);
    assert.match(text, /\[REDACTED_PHONE\]/);
    assert.ok(!/123-45-6789/.test(text));
    assert.ok(!/jane\.doe@fgcu\.edu/i.test(text));
    assert.ok(hits.some((h) => h.kind === "ssn"));
  });

  it("redacts Luhn-valid card numbers but keeps rent amounts", () => {
    const raw =
      "Monthly rent $2,450.00. Card on file 4111 1111 1111 1111 for autopay.";
    const { text } = redactSensitiveText(raw);
    assert.match(text, /\$2,450\.00/);
    assert.match(text, /\[REDACTED_CARD\]/);
    assert.ok(!/4111/.test(text));
  });

  it("redacts labeled bank accounts and DOB", () => {
    const raw =
      "Account number: 998877665544. DOB: 04/12/1999. Routing 021000021 is labeled separately.";
    const { text } = redactSensitiveText(raw);
    assert.match(text, /\[REDACTED_ACCOUNT\]/);
    assert.match(text, /\[REDACTED_DOB\]/);
  });

  it("redacts labeled SSN without dashes and EIN (not bare tax IDs)", () => {
    const raw =
      "SSN 123456789 on file. EIN: 12-3456789. Federal tax id 98-7654321 for the LLC.";
    const { text } = redactSensitiveText(raw);
    assert.match(text, /\[REDACTED_SSN\]/);
    assert.match(text, /\[REDACTED_EIN\]/);
    assert.ok(!/123456789/.test(text));
    assert.ok(!/12-3456789/.test(text));
  });

  it("is idempotent on already-redacted text", () => {
    const once = redactSensitiveText("SSN 123-45-6789").text;
    const twice = redactSensitiveText(once).text;
    assert.equal(once, twice);
  });

  it("redacts labeled driver's license numbers", () => {
    const raw =
      "Driver’s License: S123-456-78-901. DL# A1234567. License No. 99887766. Drivers license number FL12345.";
    const { text, hits } = redactSensitiveText(raw);
    assert.equal(hits.find((h) => h.kind === "drivers_license")?.count, 4);
    assert.ok(!/S123|A1234567|99887766|FL12345/.test(text));
  });

  it("keeps ordinary license words in lease clauses", () => {
    const raw =
      "A vehicle that has no current license plate or no current registration may be towed. " +
      "Only a licensed pest control professional may treat the unit. Parking is a privilege and license granted by Owner. " +
      "Only 1 vehicle per licensed Resident. Write down the vehicle license plate number. " +
      "You are prohibited from subletting, licensing, or renting the apartment.";
    const { text, redacted } = redactSensitiveText(raw);
    assert.equal(redacted, 0);
    assert.equal(text, raw);
  });

  it("findSensitiveSpans marks exactly the text redactSensitiveText replaces", () => {
    const raw = "Call (239) 555-0123 or mail tenant@example.test. SSN 123-45-6789. Rent $1,050.00.";
    const spans = findSensitiveSpans(raw);
    assert.deepEqual(
      spans.map((s) => [s.kind, raw.slice(s.start, s.end)]),
      [
        ["phone", "(239) 555-0123"],
        ["email", "tenant@example.test"],
        ["ssn", "SSN 123-45-6789"],
      ]
    );
    assert.equal(
      redactSensitiveText(raw).text,
      "Call [REDACTED_PHONE] or mail [REDACTED_EMAIL]. [REDACTED_SSN]. Rent $1,050.00."
    );
  });

  it("leaves ordinary lease money/notice language alone", () => {
    const raw =
      "Early termination fee equal to two months rent. Give 60 days written notice. Late fee of $50.";
    const { text, redacted } = redactSensitiveText(raw);
    assert.equal(redacted, 0);
    assert.equal(text, raw);
  });

  it("does not redact rent, fees, deposits, or escrow account amounts", () => {
    const raw = [
      "Monthly rent is $2,450.00 USD payable on the first.",
      "Early termination fee equal to two months rent ($4,900.00).",
      "Security deposit of $1,225.00 held in escrow account 122500.",
      "Fee schedule 100-50-2000 applies to transfers.",
      "Invoice #1234567890 for $450.",
      "Property tax ID 12-3456789 is on the county bill.",
      "Lease ID 5500-0000-0000-0004 is not a card.",
    ].join(" ");
    const { text, redacted } = redactSensitiveText(raw);
    assert.equal(redacted, 0, `unexpected hits on money text: ${text}`);
    assert.match(text, /\$2,450\.00/);
    assert.match(text, /\$4,900\.00/);
    assert.match(text, /\$1,225\.00/);
    assert.match(text, /escrow account 122500/);
    assert.match(text, /100-50-2000/);
    assert.match(text, /1234567890/);
    assert.match(text, /12-3456789/);
    assert.match(text, /5500-0000-0000-0004/);
  });

  it("still redacts real PII next to rent amounts", () => {
    const raw =
      "Rent $2,450.00. Call (239) 555-0199 or owner@oakridge.example. SSN 123-45-6789. Card on file 4111 1111 1111 1111.";
    const { text } = redactSensitiveText(raw);
    assert.match(text, /\$2,450\.00/);
    assert.match(text, /\[REDACTED_PHONE\]/);
    assert.match(text, /\[REDACTED_EMAIL\]/);
    assert.match(text, /\[REDACTED_SSN\]/);
    assert.match(text, /\[REDACTED_CARD\]/);
  });

  it("always preserves dollar amounts even when digits sit next to PII", () => {
    const raw =
      "Pay $50 late fee then call (239) 555-0199. Deposit $1,225.00. 5% penalty. 2450 dollars rent.";
    const { text } = redactSensitiveText(raw);
    assert.match(text, /\$50/);
    assert.match(text, /\$1,225\.00/);
    assert.match(text, /5%/);
    assert.match(text, /2450 dollars/);
    assert.match(text, /\[REDACTED_PHONE\]/);
  });
});

describe("redactDocumentPages + findings", () => {
  it("redacts page text used for citation grounding", () => {
    const { pages, redacted } = redactDocumentPages([
      {
        page: 1,
        text: "Contact landlord at owner@oakridge.example or 239-555-0100.",
      },
    ]);
    assert.ok(redacted >= 2);
    assert.match(pages[0].text, /\[REDACTED_EMAIL\]/);
    assert.match(pages[0].text, /\[REDACTED_PHONE\]/);
  });

  it("redacts finding quote fields", () => {
    const f = redactFindingFields({
      risk_type: "other" as const,
      severity: "low" as const,
      plain_english: "Email the office at office@example.com",
      quote: "office@example.com handles deposits",
      page: 1,
    });
    assert.match(f.plain_english, /\[REDACTED_EMAIL\]/);
    assert.match(f.quote, /\[REDACTED_EMAIL\]/);
  });
});
