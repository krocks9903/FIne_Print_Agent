import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  dueOnDay,
  maskedRecipient,
  reminderEmailContent,
} from "../apps/web/src/lib/outbound-email";

describe("outbound reminder email (offline; does not send)", () => {
  it("selects only events due on the requested day", () => {
    const events = [
      { id: "a", title: "Lease deadline", starts_at: "2026-12-20" },
      { id: "b", title: "Future deadline", starts_at: "2026-12-21" },
    ];
    assert.deepEqual(dueOnDay(events, "2026-12-20").map((e) => e.id), ["a"]);
  });
  it("sends only dates and short titles, not source document text", () => {
    const email = reminderEmailContent({
      id: "a", title: "Renewal notice", starts_at: "2026-12-20",
    });
    assert.match(email.subject, /Renewal notice/);
    assert.match(email.text, /2026-12-20/);
    assert.doesNotMatch(email.text, /verbatim contract clause/);
  });
  it("redacts sensitive addresses from the subject", () => {
    const email = reminderEmailContent({
      id: "a", title: "Contact person@example.com", starts_at: "2026-12-20",
    });
    assert.doesNotMatch(email.subject, /person@example\.com/);
  });
  it("masks the recipient in API responses", () => {
    assert.equal(maskedRecipient("person@example.com"), "p***@example.com");
  });
});
