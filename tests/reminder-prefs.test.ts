import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  parseCustomDays,
  reminderCountLabel,
  resolveLeadDays,
} from "../apps/web/src/lib/reminderPrefs.ts";

describe("reminderPrefs", () => {
  it("parses custom day offsets", () => {
    assert.deepEqual(parseCustomDays("21, 45 7"), [21, 45, 7]);
    assert.deepEqual(parseCustomDays("0 -1 abc"), []);
  });

  it("merges and sorts lead days", () => {
    assert.deepEqual(
      resolveLeadDays({
        includeDueDay: true,
        leadDays: [7, 14],
        customDays: "1, 14",
      }),
      [14, 7, 1]
    );
  });

  it("labels reminder counts", () => {
    assert.equal(
      reminderCountLabel({
        includeDueDay: true,
        leadDays: [14, 7],
        customDays: "",
      }),
      "3 reminders per deadline"
    );
    assert.equal(
      reminderCountLabel({
        includeDueDay: false,
        leadDays: [],
        customDays: "",
      }),
      "No reminders selected"
    );
  });
});
