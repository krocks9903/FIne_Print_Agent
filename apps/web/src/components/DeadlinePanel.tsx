"use client";

import { motion } from "motion/react";
import { useState } from "react";
import {
  isDueDay,
  isIsoDate,
  scheduleDeadline,
} from "@/lib/calendar/schedule";
import { soonestDeadline, type DeadlineItem } from "@/lib/deadlines";
import { DEFAULT_REMINDER_PREFS, isRentRelatedDeadline, resolveLeadDays, type ReminderPrefs } from "@/lib/reminderPrefs";
import type { PageRef } from "@/lib/nav";
import { RISK_LABELS } from "@/lib/findings";
import { AlertIcon, CalendarIcon } from "./Icons";
import { ReminderTimingFields } from "./ReminderTimingFields";

interface Props {
  items: DeadlineItem[];
  previewCount?: number;
  onOpen: (ref: PageRef) => void;
  /** When set, shows a control to (re)schedule inbox reminders for this scan. */
  scanId?: string;
  /** "lease" vs "contract" — wording for the term-end prompt. */
  noun?: "lease" | "contract";
}

/** "Key Dates & Deadlines": actions with a day count or date. The soonest gets an URGENT badge. */
export function DeadlinePanel({ items, previewCount, onOpen, scanId, noun = "lease" }: Props) {
  const visibleItems = previewCount === undefined ? items : items.slice(0, previewCount);
  const soonest = soonestDeadline(visibleItems);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");
  const [askPrefs, setAskPrefs] = useState(false);
  const [termEnd, setTermEnd] = useState("");
  const [dueDay, setDueDay] = useState("1");
  const [prefs, setPrefs] = useState<ReminderPrefs>(DEFAULT_REMINDER_PREFS);

  const eligible = items.filter((d) => prefs.includeRentReminders || !isRentRelatedDeadline(d));
  const needsTermEnd = eligible.some((d) => d.when.kind === "days" && d.when.anchor === "before_end");
  const needsDueDay = eligible.some((d) => d.when.kind === "days" && d.when.anchor === "after_due");
  const relative = needsTermEnd || needsDueDay;
  const anchors = {
    termEnd: isIsoDate(termEnd) ? termEnd : undefined,
    dueDay: isDueDay(Number(dueDay)) ? Number(dueDay) : undefined,
  };
  const previewPicks = eligible.flatMap((d) => {
    const { date, basis } = scheduleDeadline(d, anchors);
    return date ? [{ title: d.action, date, basis, key: d.key }] : [];
  });
  const leadDays = resolveLeadDays(prefs);
  const anchorsReady = (!needsTermEnd || Boolean(anchors.termEnd)) && (!needsDueDay || Boolean(anchors.dueDay));
  const canSave = (prefs.includeDueDay || leadDays.length > 0) &&
    (items.length === 0 || (anchorsReady && previewPicks.length > 0));

  const saveFromPrefs = async () => {
    if (!scanId || !canSave) return;
    setBusy(true);
    setError("");
    setStatus("");
    try {
      const picks = previewPicks.map(({ title, date }) => ({ title, date }));
      const res = await fetch(`/api/scans/${scanId}/reminders`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          picks: items.length ? picks : undefined,
          leadDays,
          includeDueDay: prefs.includeDueDay,
          includeRentReminders: prefs.includeRentReminders,
        }),
      });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error ?? ("Could not schedule (" + res.status + ")"));
      const cal = body.calendar_events?.length ?? 0;
      const mail = body.reminder_emails?.length ?? 0;
      if (cal === 0 && mail === 0) {
        setStatus(body.skipped?.[0] ?? "No dated deadlines found to remind you about.");
      } else {
        setStatus(`Saved ${cal} calendar and ${mail} inbox reminders. Open Timeline for Google Calendar or .ics.`);
        setAskPrefs(false);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const openPrefs = () => {
    setAskPrefs(true);
    setStatus("");
    setError("");
  };

  return (
    <section className="deadlinepanel" aria-labelledby="deadline-title">
      <div className="deadlinepanel__head">
        <h2 id="deadline-title" className="deadlinepanel__title">
          Key Dates &amp; Deadlines
        </h2>
        {scanId ? (
          <div className="deadlinepanel__actions">
            <button
              type="button"
              className="btn btn--secondary btn--sm"
              onClick={openPrefs}
              disabled={busy}
            >
              {busy ? "Scheduling…" : "Email reminders"}
            </button>
            <a className="link-btn" href="/mailbox">
              Open inbox →
            </a>
          </div>
        ) : null}
      </div>

      {askPrefs ? (
        <div className="deadlinepanel__ask" role="group" aria-label="Reminder preferences">
          <ReminderTimingFields
            value={prefs}
            onChange={setPrefs}
            disabled={busy}
            askRentReminders={items.some(isRentRelatedDeadline)}
          />

          {relative ? (
            <>
              <p className="deadlinepanel__ask-lead">
                Confirm the dates FinePrint needs to calculate your deadlines.
              </p>
              {needsTermEnd ? (
                <label className="deadlinepanel__field">
                  <span>When does this {noun} term end?</span>
                  <input
                    type="date"
                    value={termEnd}
                    onChange={(e) => setTermEnd(e.target.value)}
                    disabled={busy}
                  />
                </label>
              ) : null}
              {needsDueDay ? (
                <label className="deadlinepanel__field">
                  <span>Which day of the month is rent/payment due?</span>
                  <select
                    value={dueDay}
                    onChange={(e) => setDueDay(e.target.value)}
                    disabled={busy}
                  >
                    {Array.from({ length: 28 }, (_, i) => i + 1).map((n) => (
                      <option key={n} value={n}>
                        {n}
                      </option>
                    ))}
                  </select>
                </label>
              ) : null}
              {previewPicks.length > 0 ? (
                <ul className="deadlinepanel__preview">
                  {previewPicks.map((p) => (
                    <li key={p.key}>
                      <strong>{p.title}</strong>
                      <span>
                        → {p.date}
                        {p.basis ? ` (${p.basis})` : ""}
                      </span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="deadlinepanel__ask-hint">
                  {needsTermEnd && !isIsoDate(termEnd)
                    ? `Pick the ${noun} end date to see the notice deadline.`
                    : "Fill in the date fields above to preview reminder dates."}
                </p>
              )}
            </>
          ) : null}

          {!relative && items.length > 0 && previewPicks.length === 0 ? (
            <p className="deadlinepanel__ask-hint">No eligible dates here. Open Timeline to choose a date.</p>
          ) : null}
          <div className="deadlinepanel__actions">
            <button
              type="button"
              className="btn btn--secondary btn--sm"
              disabled={busy || !canSave}
              onClick={saveFromPrefs}
            >
              {busy ? "Scheduling…" : "Save reminders"}
            </button>
            <button
              type="button"
              className="link-btn"
              disabled={busy}
              onClick={() => setAskPrefs(false)}
            >
              Cancel
            </button>
          </div>
        </div>
      ) : null}

      {status ? (
        <p className="deadlinepanel__status">
          {status}{" "}
          {status.startsWith("Saved") ? (
            <a className="link-btn" href="/mailbox">
              View
            </a>
          ) : null}
        </p>
      ) : null}
      {error ? <p className="deadlinepanel__error">{error}</p> : null}
      {items.length === 0 ? (
        <p className="deadlinepanel__empty">
          No dates or notice windows appeared in the quoted clauses.
          {scanId
            ? " You can still try Email reminders if the document text has a dated deadline."
            : null}
        </p>
      ) : (
        <ul className="deadlinepanel__list">
          {visibleItems.map((d, i) => {
            const urgent = soonest?.key === d.key;
            return (
              <motion.li
                key={d.key}
                className={`deadlinerow${urgent ? " deadlinerow--urgent" : ""}`}
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.3, delay: i * 0.06 }}
              >
                <span className="deadlinerow__icon">
                  {urgent ? <AlertIcon size={18} /> : <CalendarIcon size={18} />}
                </span>
                <span className="deadlinerow__body">
                  <span className="deadlinerow__action">{d.action}</span>
                  <span className="deadlinerow__meta">
                    {RISK_LABELS[d.risk_type]} ·{" "}
                    <button
                      type="button"
                      className="page-link"
                      onClick={() => onOpen({ findingId: d.findingId, page: d.page })}
                      aria-label={`${d.action}: open page ${d.page} in Contract Review`}
                    >
                      Page {d.page}
                    </button>
                    {d.when.kind === "days" && d.when.anchor === "before_end" ? (
                      <> · needs {noun} end date</>
                    ) : null}
                  </span>
                </span>
                <span className="deadline-period">
                  {d.when.kind === "days"
                    ? `${d.when.days}${d.when.business ? " business" : ""} days`
                    : d.when.text}
                </span>
              </motion.li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
