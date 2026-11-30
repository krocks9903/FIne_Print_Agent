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
import type { PageRef } from "@/lib/nav";
import { RISK_LABELS } from "@/lib/findings";
import { AlertIcon, CalendarIcon } from "./Icons";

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
  const [askAnchors, setAskAnchors] = useState(false);
  const [termEnd, setTermEnd] = useState("");
  const [dueDay, setDueDay] = useState("1");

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

  const previewPicks = useMemo(() => {
    return items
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
  }, [items, anchors]);

  const anchorsReady =
    (!needsTermEnd || isIsoDate(termEnd)) &&
    (!needsDueDay || isDueDay(Number(dueDay)));

  const postReminders = useCallback(
    async (picks?: Array<{ title: string; date: string }>) => {
      if (!scanId) return;
      setBusy(true);
      setError("");
      setStatus("");
      try {
        const res = await fetch(`/api/scans/${scanId}/reminders`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(picks?.length ? { picks } : {}),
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
          setAskAnchors(false);
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
      } finally {
        setBusy(false);
      }
    },
    [scanId]
  );

  const scheduleReminders = useCallback(async () => {
    if (!scanId) return;
    // Relative windows ("60 days before the term ends") need a real end/due date first.
    if (relativeOnly && !anchorsReady) {
      setAskAnchors(true);
      setStatus("");
      setError("");
      return;
    }
    if (relativeOnly && previewPicks.length > 0) {
      await postReminders(
        previewPicks.map((p) => ({ title: p.title, date: p.date }))
      );
      return;
    }
    await postReminders();
  }, [scanId, relativeOnly, anchorsReady, previewPicks, postReminders]);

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
              onClick={() => void scheduleReminders()}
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

      {askAnchors ? (
        <div className="deadlinepanel__ask" role="group" aria-label="Clarify deadline dates">
          <p className="deadlinepanel__ask-lead">
            The {noun} says something like “60 days written notice” but not <em>which</em>{" "}
            calendar day that lands on. Tell FinePrint when the term ends
            {needsDueDay ? " (and which day rent is due)" : ""}, and we’ll compute the notice
            date for reminders.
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
                : "Fill in the fields above to preview reminder dates."}
            </p>
          )}
          <div className="deadlinepanel__actions">
            <button
              type="button"
              className="btn btn--secondary btn--sm"
              disabled={busy || !anchorsReady || previewPicks.length === 0}
              onClick={() =>
                void postReminders(
                  previewPicks.map((p) => ({ title: p.title, date: p.date }))
                )
              }
            >
              {busy ? "Scheduling…" : "Save reminders with these dates"}
            </button>
            <button
              type="button"
              className="link-btn"
              disabled={busy}
              onClick={() => setAskAnchors(false)}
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
