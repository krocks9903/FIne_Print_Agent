"use client";

import { motion } from "motion/react";
import { useCallback, useMemo, useState } from "react";
import {
  isDueDay,
  isIsoDate,
  scheduleDeadline,
  type CalendarAnchors,
} from "@/lib/calendar/schedule";
import { soonestDeadline, type DeadlineItem } from "@/lib/deadlines";
import { isRentRelatedDeadline, resolveLeadDays } from "@/lib/reminderPrefs";
import type { PageRef } from "@/lib/nav";
import { RISK_LABELS } from "@/lib/findings";
import { AlertIcon, CalendarIcon } from "./Icons";
import {
  DEFAULT_REMINDER_PREFS,
  ReminderTimingFields,
  type ReminderPrefs,
} from "./ReminderTimingFields";

interface Props {
  items: DeadlineItem[];
  onOpen: (ref: PageRef) => void;
  /** When set, shows a control to (re)schedule inbox reminders for this scan. */
  scanId?: string;
  /** "lease" vs "contract" — wording for the term-end prompt. */
  noun?: "lease" | "contract";
}

/** "Key Dates & Deadlines": actions with a day count or date. The soonest gets an URGENT badge. */
export function DeadlinePanel({ items, onOpen, scanId, noun = "lease" }: Props) {
  const soonest = soonestDeadline(items);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");
  const [askPrefs, setAskPrefs] = useState(false);
  const [termEnd, setTermEnd] = useState("");
  const [dueDay, setDueDay] = useState("1");
  const [prefs, setPrefs] = useState<ReminderPrefs>(DEFAULT_REMINDER_PREFS);

  const needsTermEnd = items.some(
    (d) => d.when.kind === "days" && d.when.anchor === "before_end"
  );
  const needsDueDay = items.some(
    (d) => d.when.kind === "days" && d.when.anchor === "after_due"
  );
  const relativeOnly = needsTermEnd || needsDueDay;

  const anchors: CalendarAnchors = useMemo(
    () => ({
      termEnd: isIsoDate(termEnd) ? termEnd : undefined,
      dueDay: isDueDay(Number(dueDay)) ? Number(dueDay) : undefined,
    }),
    [termEnd, dueDay]
  );

  const hasRentDeadlines = items.some(isRentRelatedDeadline);

  const previewPicks = useMemo(() => {
    return items
      .filter((d) => prefs.includeRentReminders || !isRentRelatedDeadline(d))
      .map((d) => {
        const s = scheduleDeadline(d, anchors);
        if (!s.date || !isIsoDate(s.date)) return null;
        return {
          title: d.action,
          date: s.date,
          basis: s.basis,
          key: d.key,
        };
      })
      .filter((p): p is NonNullable<typeof p> => p !== null);
  }, [items, anchors, prefs.includeRentReminders]);

  const anchorsReady =
    (!needsTermEnd || isIsoDate(termEnd)) &&
    (!needsDueDay || isDueDay(Number(dueDay)));

  const leadDays = resolveLeadDays(prefs);
  const timingOk = prefs.includeDueDay || leadDays.length > 0;
  const canSave =
    timingOk &&
    (!relativeOnly || (anchorsReady && previewPicks.length > 0));

  const postReminders = useCallback(
    async (picks?: Array<{ title: string; date: string }>) => {
      if (!scanId) return;
      if (!timingOk) {
        setError("Choose at least one reminder time.");
        return;
      }
      setBusy(true);
      setError("");
      setStatus("");
      try {
        const res = await fetch(`/api/scans/${scanId}/reminders`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            ...(picks?.length ? { picks } : {}),
            leadDays,
            includeDueDay: prefs.includeDueDay,
          }),
        });
        const body = await res.json();
        if (!res.ok) throw new Error(body.error ?? `Could not schedule (${res.status})`);
        const cal = body.calendar_events?.length ?? 0;
        const mail = body.reminder_emails?.length ?? 0;
        if (cal === 0 && mail === 0) {
          setStatus(body.skipped?.[0] ?? "No dated deadlines found to remind you about.");
        } else {
          setStatus(
            `Saved ${cal} calendar reminder${cal === 1 ? "" : "s"} and ${mail} inbox reminder${mail === 1 ? "" : "s"}. For Google Calendar or .ics, open Key Terms.`
          );
          setAskPrefs(false);
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
      } finally {
        setBusy(false);
      }
    },
    [scanId, timingOk, leadDays, prefs.includeDueDay]
  );

  const openPrefs = () => {
    setAskPrefs(true);
    setStatus("");
    setError("");
  };

  const saveFromPrefs = () => {
    if (relativeOnly) {
      void postReminders(previewPicks.map((p) => ({ title: p.title, date: p.date })));
      return;
    }
    // Absolute dates in the doc: still send picks when we can resolve them from items.
    const dated = items
      .filter((d) => prefs.includeRentReminders || !isRentRelatedDeadline(d))
      .map((d) => {
        const s = scheduleDeadline(d, {});
        if (!s.date || !isIsoDate(s.date)) return null;
        return { title: d.action, date: s.date };
      })
      .filter((p): p is { title: string; date: string } => p !== null);
    void postReminders(dated.length ? dated : undefined);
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
            askRentReminders={hasRentDeadlines}
          />

          {relativeOnly ? (
            <>
              <p className="deadlinepanel__ask-lead">
                The {noun} says something like “60 days written notice” but not <em>which</em>{" "}
                calendar day that lands on. Tell FinePrint when the term ends
                {needsDueDay ? " (and which day rent is due)" : ""}, and we’ll compute the notice
                date.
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
          {items.map((d, i) => {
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
                      aria-label={`${d.action}: open page ${d.page} in the Document Map`}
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
