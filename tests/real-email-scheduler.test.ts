import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  approveScanEvents, dateInZone, emailTimeUtc, planDelivery,
  processApprovedEvents,
} from "../apps/web/src/lib/real-email-scheduler";
import { reminderEmailContent, sendReminderEmail } from "../apps/web/src/lib/outbound-email";

describe("real scheduled reminders (offline; never sends)", () => {
  it("schedules at local 9 AM correctly across daylight saving time", () => {
    assert.equal(emailTimeUtc("2026-12-20"), "2026-12-20T14:00:00.000Z");
    assert.equal(emailTimeUtc("2027-06-20"), "2027-06-20T13:00:00.000Z");
  });

  it("checks local date, not the server's UTC calendar day", () => {
    assert.equal(dateInZone(new Date("2026-11-30T00:01:00Z")), "2026-11-29");
  });

  it("plans near-term reminders with Resend and defers distant dates", () => {
    const now = new Date("2026-11-29T23:00:00Z");
    assert.equal(planDelivery({ starts_at: "2026-12-05" }, now).kind, "schedule");
    assert.equal(planDelivery({ starts_at: "2027-02-20" }, now).kind, "later");
    assert.equal(planDelivery({ starts_at: "2026-11-20" }, now).kind, "past");
    assert.equal(planDelivery({ starts_at: "2026-02-30" }, now).kind, "invalid");
  });

  it("formats a lead email with the original deadline, without quoting contract text", () => {
    const body = reminderEmailContent({
      id: "rem-14", title: "Reminder (14d): give written notice",
      starts_at: "2026-12-06", notes: "Lead reminder 14 day(s) before 2026-12-20",
    }).text;
    assert.match(body, /Original deadline: 2026-12-20/);
    assert.match(body, /Reminder date: 2026-12-06/);
    assert.doesNotMatch(body, /Quoted from your document/);
  });

  it("passes scheduled_at to Resend without sending to the network", async () => {
    const previousFetch = globalThis.fetch;
    const prior = {
      RESEND_API_KEY: process.env.RESEND_API_KEY,
      FINEPRINT_EMAIL_FROM: process.env.FINEPRINT_EMAIL_FROM,
      FINEPRINT_EMAIL_TO: process.env.FINEPRINT_EMAIL_TO,
    };
    try {
      process.env.RESEND_API_KEY = "re_MOCK_ONLY";
      process.env.FINEPRINT_EMAIL_FROM = "FinePrint <onboarding@resend.dev>";
      process.env.FINEPRINT_EMAIL_TO = "testuser@example.com";
      let calls = 0;
      globalThis.fetch = async (_input, init) => {
        calls++;
        const body = JSON.parse(String(init?.body ?? "{}"));
        assert.equal(body.to[0], "testuser@example.com");
        assert.ok(body.scheduled_at, "Resend must receive scheduled_at");
        assert.match(String(init?.headers && (init.headers as Record<string, string>)["Idempotency-Key"]), /^fineprint-/);
        return new Response(JSON.stringify({ id: "fake-acceptance" }), { status: 200 });
      };
      const time = new Date(Date.now() + 2 * 60_000).toISOString();
      const result = await sendReminderEmail({
        id: "fake-event", title: "Test scheduled notification", starts_at: "2026-12-20",
      }, time);
      assert.equal(result.id, "fake-acceptance");
      assert.equal(calls, 1);
    } finally {
      globalThis.fetch = previousFetch;
      for (const [key, value] of Object.entries(prior)) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
    }
  });

  it("requires explicit opt-in and persists it; past events never send", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "fp-email-sched-"));
    process.env.FINEPRINT_EMAIL_STATE_FILE = path.join(dir, "state.json");
    process.env.FINEPRINT_EMAIL_TO = "test@example.com";
    const past = { id: "event-past", title: "Past notice", starts_at: "2026-11-01", related_scan_id: "scanA" };
    assert.equal((await processApprovedEvents([past], { now: new Date("2026-11-29T23:00:00Z") })).eligible, 0);
    assert.equal(await approveScanEvents("scanA", [past]), 1);
    const result = await processApprovedEvents([past], { now: new Date("2026-11-29T23:00:00Z") });
    assert.equal(result.past, 1);
    assert.equal(result.sent_now + result.scheduled, 0);
    const raw = JSON.parse(await readFile(process.env.FINEPRINT_EMAIL_STATE_FILE, "utf8"));
    assert.equal(raw.approved["event-past"].scanId, "scanA");
    assert.deepEqual(raw.delivered, {});
    delete process.env.FINEPRINT_EMAIL_STATE_FILE;
  });
});
