import { describe, it } from "node:test";
import assert from "node:assert/strict";
import os from "node:os";
import path from "node:path";
import { mkdtemp } from "node:fs/promises";
import { access } from "node:fs/promises";
import {
  DEMO_INBOX,
  resetMailboxStoreForTests,
} from "@fineprint/mcp-mailbox";
import {
  extractDeadlineEvents,
  scheduleEmailReminders,
  scheduleRemindersFromDatedPicks,
  triageEmailBodyMock,
} from "@fineprint/agent";

describe("mailbox + calendar (M3)", () => {
  it("lists non-noise demo emails by default", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "fp-mail-"));
    const store = resetMailboxStoreForTests(dir);
    const listed = await store.listEmails("");
    assert.ok(listed.every((m) => !m.labels.includes("noise")));
    assert.ok(listed.some((m) => m.id === "msg_lease_renewal"));
    assert.equal(
      listed.find((m) => m.id === "msg_spam"),
      undefined
    );
  });

  it("extracts notice deadline from lease renewal email", () => {
    const lease = DEMO_INBOX.find((m) => m.id === "msg_lease_renewal")!;
    const events = extractDeadlineEvents(lease.body_text, {
      related_email_id: lease.id,
      source: "email",
    });
    assert.ok(
      events.some((e) => e.starts_at.startsWith("2026-12-20")),
      `expected Dec 20 2026, got ${JSON.stringify(events)}`
    );
  });

  it("fixture attachment PDFs resolve on disk", async () => {
    for (const msg of DEMO_INBOX) {
      for (const att of msg.attachments) {
        if (!att.path) continue;
        await access(att.path);
      }
    }
  });

  it("mock-triages contractor email for payment / retainer language", () => {
    const msg = DEMO_INBOX.find((m) => m.id === "msg_contractor")!;
    const findings = triageEmailBodyMock(msg);
    assert.ok(findings.length >= 1, "expected at least one grounded finding");
    assert.ok(
      findings.some(
        (f) =>
          f.risk_type === "payment_obligation" ||
          f.risk_type === "deposit_forfeiture"
      ),
      `unexpected types: ${findings.map((f) => f.risk_type)}`
    );
  });

  it("proposes calendar events into the mailbox store", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "fp-cal-"));
    const store = resetMailboxStoreForTests(dir);
    const before = await store.listCalendar();
    await store.proposeCalendarEvent({
      title: "Test reminder",
      starts_at: "2026-12-01",
      all_day: true,
      source: "manual",
    });
    const after = await store.listCalendar();
    assert.equal(after.length, before.length + 1);
  });

  it("schedules inbox + lead-time calendar reminders from dated deadline text", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "fp-remind-"));
    resetMailboxStoreForTests(dir);
    process.env.FINEPRINT_MAILBOX_DIR = dir;

    const date = new Date(Date.now() + 30 * 86_400_000);
    const iso = date.toISOString().slice(0, 10);
    const [year, month, day] = iso.split("-");
    const stated = [month, day, year].join("/");
    const result = await scheduleEmailReminders({
      text: "Notice deadline: " + stated + ". Payment due: " + stated + ".",
      related_scan_id: "scan-test-1",
      source: "document_scan",
      titlePrefix: "Lease",
      leadDays: [14, 7],
    });

    assert.ok(result.calendar_events.length >= 1, "expected deadline calendar events");
    assert.ok(
      result.calendar_events.some((e) => e.starts_at === iso),
      "expected an event on the deadline"
    );
    assert.ok(
      result.calendar_events.some((e) => /Reminder \(14d\)/i.test(e.title)),
      "expected 14-day lead reminder"
    );
    assert.ok(result.reminder_emails.length >= 1, "expected inbox reminder email");
    assert.ok(
      result.reminder_emails.every((m) => m.labels.includes("reminder")),
      "reminder emails must carry reminder label"
    );
    assert.ok(
      result.reminder_emails.some((m) => /\(14d\)/.test(m.subject)),
      "expected a 14-day lead inbox reminder email"
    );
    assert.ok(
      result.reminder_emails.some((m) => /\(due\)/.test(m.subject)),
      "expected a deadline-day inbox reminder email"
    );

    const store = resetMailboxStoreForTests(dir);
    const listed = await store.listReminders();
    assert.ok(listed.length >= 1);
  });

  it("schedules FinePrint reminders from dates selected in the results", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "fp-picks-"));
    resetMailboxStoreForTests(dir);
    process.env.FINEPRINT_MAILBOX_DIR = dir;

    const date = new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10);
    const result = await scheduleRemindersFromDatedPicks({
      related_scan_id: "scan-picks-1",
      leadDays: [14, 7],
      picks: [
        {
          title: "Give notice to avoid auto-renewal",
          date,
          quote: "Tenant must give 60 days written notice",
        },
      ],
    });

    assert.ok(result.calendar_events.some((e) => e.starts_at === date));
    assert.ok(result.calendar_events.some((e) => /Reminder \(14d\)/i.test(e.title)));
    // One inbox email per lead day that is still upcoming, plus the deadline-day email.
    assert.equal(result.reminder_emails.length, 3);
    assert.ok(result.reminder_emails.every((m) => m.thread_id.includes("scan-picks-1")));
    assert.ok(result.reminder_emails.some((m) => /auto-renewal/i.test(m.subject)));
    assert.ok(result.reminder_emails.some((m) => /\(14d\)/.test(m.subject)));
    assert.ok(result.reminder_emails.some((m) => /\(7d\)/.test(m.subject)));
    assert.ok(result.reminder_emails.some((m) => /\(due\)/.test(m.subject)));
  });

  it("keeps the calendar deadline when only a lead-day email was selected", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "fp-reminder-timing-"));
    resetMailboxStoreForTests(dir);
    const date = new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10);
    const result = await scheduleRemindersFromDatedPicks({
      related_scan_id: "scan-lead-only",
      picks: [{ title: "Give notice", date }],
      leadDays: [7],
      includeDueDay: false,
    });
    const due = result.calendar_events.find((event) => event.starts_at === date);
    const lead = result.calendar_events.find((event) => event.starts_at !== date);
    assert.ok(due);
    assert.ok(lead);
    assert.deepEqual(result.email_event_ids, [lead.id]);
    assert.equal(result.reminder_emails.length, 1);
  });

  it("keeps notice dates and omits payment dates when payments are opted out", () => {
    const text = "Notice deadline: January 15, 2028. Payment due: February 1, 2028.";
    const events = extractDeadlineEvents(text, { includePayment: false });
    assert.deepEqual(events.map((e) => e.starts_at), ["2028-01-15"]);
  });

  it("redacts PII in reminder email and calendar quote fields", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "fp-redact-rem-"));
    resetMailboxStoreForTests(dir);
    process.env.FINEPRINT_MAILBOX_DIR = dir;

    const result = await scheduleRemindersFromDatedPicks({
      related_scan_id: "scan-pii-1",
      leadDays: [],
      picks: [
        {
          title: "Call landlord at (239) 555-0199",
          date: "2026-12-20",
          quote: "Contact jane.doe@fgcu.edu or SSN 123-45-6789 before renewing.",
        },
      ],
    });

    assert.match(result.calendar_events[0].title, /\[REDACTED_PHONE\]/);
    assert.match(result.calendar_events[0].quote ?? "", /\[REDACTED_EMAIL\]/);
    assert.match(result.calendar_events[0].quote ?? "", /\[REDACTED_SSN\]/);
    assert.match(result.reminder_emails[0].body_text, /\[REDACTED_EMAIL\]/);
    assert.ok(!/123-45-6789/.test(result.reminder_emails[0].body_text));
  });
});
