"use client";

import { useCallback, useEffect, useState } from "react";
import { CALENDAR_CHANNEL, eventsForPicks, type CalendarPick } from "@/lib/calendar/events";
import { buildIcs } from "@/lib/calendar/ics";
import type { CalendarAnchors } from "@/lib/calendar/schedule";
import type { DeadlineItem } from "@/lib/deadlines";
import type { ViewFinding } from "@/lib/findings";
import { DEFAULT_REMINDER_PREFS, isRentRelatedDeadline, resolveLeadDays } from "@/lib/reminderPrefs";
import type { ReminderDatePick } from "@fineprint/agent";
import { ReminderTimingFields } from "./ReminderTimingFields";

interface Props {
  scanId: string;
  docHash: string;
  fileName: string;
  findings: ViewFinding[];
  deadlines: DeadlineItem[];
  anchors: CalendarAnchors;
  picks: CalendarPick[];
  rentReminder?: ReminderDatePick;
}

interface GoogleStatus {
  configured: boolean;
  connected: boolean;
  email: string | null;
}

interface Note {
  tone: "ok" | "error";
  text: string;
  openDate?: string;
  /** Link to the FinePrint inbox after local reminders are saved. */
  mailbox?: boolean;
}

interface FinePrintReminders {
  calendar: number;
  emails: number;
}

/**
 * Calendar export: Google Calendar sync, an .ics download that needs no sign-in, FinePrint inbox
 * reminders (PR #7), and opt-in real reminder emails through Resend (PR #8).
 */
export function CalendarExport({ scanId, docHash, fileName, findings, deadlines, anchors, picks, rentReminder }: Props) {
  const [google, setGoogle] = useState<GoogleStatus | null>(null);
  const [busy, setBusy] = useState<"connect" | "add" | "disconnect" | "inbox" | "schedule" | null>(null);
  const [note, setNote] = useState<Note | null>(null);
  const [fp, setFp] = useState<FinePrintReminders | null>(null);
  const [realEmailEnabled, setRealEmailEnabled] = useState(false);
  const [prefs, setPrefs] = useState(DEFAULT_REMINDER_PREFS);

  const deadlineByKey = new Map(deadlines.map((d) => [d.key, d]));
  const reminderPicks = picks.filter((p) => {
    const deadline = deadlineByKey.get(p.key);
    return deadline && (prefs.includeRentReminders || !isRentRelatedDeadline(deadline));
  });
  const leadDays = resolveLeadDays(prefs);
  const selectedRent = prefs.includeRentReminders ? rentReminder : undefined;
  const remindersReady = (reminderPicks.length > 0 || Boolean(selectedRent)) &&
    (prefs.includeDueDay || leadDays.length > 0);

  const refreshFinePrint = useCallback(async () => {
    try {
      const res = await fetch(`/api/scans/${scanId}/reminders`, { cache: "no-store" });
      if (!res.ok) return;
      const body = (await res.json()) as { calendar_events?: unknown[]; reminder_emails?: unknown[] };
      setFp({ calendar: body.calendar_events?.length ?? 0, emails: body.reminder_emails?.length ?? 0 });
    } catch {
      /* the demo mailbox may be unavailable in some deploys */
    }
  }, [scanId]);

  const saveFinePrintReminders = async (): Promise<(FinePrintReminders & { emailEventIds: string[] }) | null> => {
    if (!remindersReady) return null;
    const findingById = new Map(findings.map((f) => [f.id, f]));
    const body: ReminderDatePick[] = reminderPicks.flatMap((p) => {
      const d = deadlineByKey.get(p.key);
      return d ? [{ title: d.action, date: p.date, quote: findingById.get(d.findingId)?.quote }] : [];
    });
    if (selectedRent) body.push(selectedRent);
    if (body.length === 0) return null;
    const res = await fetch(`/api/scans/${scanId}/reminders`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ picks: body, leadDays, includeDueDay: prefs.includeDueDay }),
    });
    const result = (await res.json().catch(() => ({}))) as {
      error?: string;
      calendar_events?: unknown[];
      reminder_emails?: unknown[];
      email_event_ids?: string[];
    };
    if (!res.ok) throw new Error(result.error ?? `Could not save FinePrint reminders (${res.status})`);
    await refreshFinePrint();
    return {
      calendar: result.calendar_events?.length ?? 0,
      emails: result.reminder_emails?.length ?? 0,
      emailEventIds: result.email_event_ids ?? [],
    };
  };

  useEffect(() => {
    void refreshFinePrint();
    void fetch("/api/reminders/schedule-status")
      .then((r) => r.json())
      .then((r: { enabled?: boolean }) => setRealEmailEnabled(r.enabled === true))
      .catch(() => setRealEmailEnabled(false));
  }, [refreshFinePrint]);

  const refresh = useCallback(async () => {
    try {
      const res = await fetch("/api/calendar/status", { cache: "no-store" });
      if (!res.ok) throw new Error(`status ${res.status}`);
      const body = (await res.json()) as { google: GoogleStatus };
      setGoogle(body.google);
    } catch {
      // Keep google null so the UI retries / shows "Checking…" instead of pretending
      // Google Calendar was never set up on this server.
      setGoogle(null);
    }
  }, []);

  // The OAuth popup reports back over a BroadcastChannel (postMessage as a fallback).
  useEffect(() => {
    void refresh();
    const onResult = (data: unknown) => {
      const m = data as { type?: string; ok?: boolean; message?: string } | null;
      if (m?.type !== CALENDAR_CHANNEL) return;
      setBusy(null);
      setNote(m.ok ? { tone: "ok", text: "Google Calendar connected." } : { tone: "error", text: m.message ?? "Not connected." });
      void refresh();
    };
    let channel: BroadcastChannel | null = null;
    try {
      channel = new BroadcastChannel(CALENDAR_CHANNEL);
      channel.onmessage = (e) => onResult(e.data);
    } catch {
      // very old browser: the message and focus listeners still work
    }
    const onMessage = (e: MessageEvent) => {
      if (e.origin === window.location.origin) onResult(e.data);
    };
    const onFocus = () => void refresh();
    window.addEventListener("message", onMessage);
    window.addEventListener("focus", onFocus);
    return () => {
      channel?.close();
      window.removeEventListener("message", onMessage);
      window.removeEventListener("focus", onFocus);
    };
  }, [refresh]);

  const connect = () => {
    setNote(null);
    const popup = window.open("/api/calendar/google/connect", "fineprint-calendar", "popup,width=520,height=700");
    if (!popup) {
      setNote({ tone: "error", text: "Your browser blocked the sign-in window. Allow pop-ups for this site and try again." });
      return;
    }
    setBusy("connect");
    const timer = window.setInterval(() => {
      if (!popup.closed) return;
      window.clearInterval(timer);
      setBusy((b) => (b === "connect" ? null : b));
      void refresh();
    }, 500);
  };

  const addToGoogle = async () => {
    setBusy("add");
    setNote(null);
    try {
      const res = await fetch("/api/calendar/google/events", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ scanId, termEnd: anchors.termEnd, dueDay: anchors.dueDay, items: picks }),
      });
      const body = (await res.json().catch(() => ({}))) as {
        error?: string;
        reconnect?: boolean;
        added?: number;
        updated?: number;
        failed?: Array<{ error: string }>;
      };
      if (!res.ok) {
        if (body.reconnect) setGoogle((g) => g && { ...g, connected: false, email: null });
        setNote({ tone: "error", text: body.error ?? `Couldn't add the events (${res.status}).` });
        return;
      }
      const added = body.added ?? 0;
      const updated = body.updated ?? 0;
      const failed = body.failed ?? [];
      const parts = [added ? `Added ${added} ${added === 1 ? "event" : "events"}` : null, updated ? `updated ${updated} already in your calendar` : null].filter(Boolean);
      // Keep FinePrint inbox reminders in step with what went to Google.
      let mailboxNote = "";
      let mailbox = false;
      try {
        const saved = await saveFinePrintReminders();
        if (saved && (saved.calendar > 0 || saved.emails > 0)) {
          mailboxNote = ` Also saved ${saved.emails} inbox reminder${saved.emails === 1 ? "" : "s"} in FinePrint.`;
          mailbox = true;
        }
      } catch {
        mailboxNote = " Google events saved; FinePrint inbox reminders could not be written.";
      }
      setNote({
        tone: failed.length ? "error" : "ok",
        text: `${parts.length ? `${parts.join(", ")}.` : ""}${failed.length ? ` ${failed.length} failed: ${failed[0].error}` : ""}${mailboxNote}`.trim(),
        openDate: [...picks].sort((a, b) => a.date.localeCompare(b.date))[0]?.date,
        mailbox,
      });
    } catch {
      setNote({ tone: "error", text: "Couldn't reach the server. Check your connection and try again." });
    } finally {
      setBusy(null);
    }
  };

  const disconnect = async () => {
    setBusy("disconnect");
    try {
      await fetch("/api/calendar/google/disconnect", { method: "POST" });
      setNote({ tone: "ok", text: "Disconnected. FinePrint can no longer add events. Events already added stay in your calendar." });
    } finally {
      setBusy(null);
      void refresh();
    }
  };

  const download = async () => {
    const { events } = eventsForPicks({ findings, deadlines, anchors, picks, fileName, docHash });
    const url = URL.createObjectURL(new Blob([buildIcs(events)], { type: "text/calendar;charset=utf-8" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = `${fileName.replace(/\.pdf$/i, "") || "fineprint"}-deadlines.ics`;
    a.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);

    setBusy("inbox");
    setNote(null);
    try {
      const saved = await saveFinePrintReminders();
      setNote(
        saved && (saved.calendar > 0 || saved.emails > 0)
          ? { tone: "ok", text: `Downloaded .ics and saved ${saved.emails} FinePrint inbox reminder${saved.emails === 1 ? "" : "s"}.`, mailbox: true }
          : { tone: "ok", text: "Downloaded .ics." }
      );
    } catch (err) {
      setNote({ tone: "error", text: `Downloaded .ics, but FinePrint reminders failed: ${err instanceof Error ? err.message : String(err)}` });
    } finally {
      setBusy(null);
    }
  };

  const saveInboxOnly = async () => {
    setBusy("inbox");
    setNote(null);
    try {
      const saved = await saveFinePrintReminders();
      if (!saved || (saved.calendar === 0 && saved.emails === 0)) {
        setNote({ tone: "error", text: "No dated deadlines selected to remind you about." });
        return;
      }
      setNote({
        tone: "ok",
        text: `Saved ${saved.calendar} calendar reminder${saved.calendar === 1 ? "" : "s"} and ${saved.emails} inbox reminder${saved.emails === 1 ? "" : "s"} in FinePrint.`,
        mailbox: true,
      });
    } catch (err) {
      setNote({ tone: "error", text: err instanceof Error ? err.message : String(err) });
    } finally {
      setBusy(null);
    }
  };

  const scheduleRealEmails = async () => {
    if (!window.confirm("This will send today's selected reminders now and schedule future real emails to your configured recipient. Continue?")) return;
    setBusy("schedule");
    setNote(null);
    try {
      const saved = await saveFinePrintReminders();
      if (!saved?.emailEventIds.length) throw new Error("Choose at least one upcoming reminder date.");
      const res = await fetch(`/api/scans/${scanId}/email-schedule`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ eventIds: saved.emailEventIds }),
      });
      const result = (await res.json()) as {
        error?: string; opted_in?: number; scheduled?: number; sent_now?: number;
        already_accepted?: number; awaiting_window?: number; failed?: number;
      };
      if (!res.ok && !result.opted_in) throw new Error(result.error ?? "Could not schedule email reminders.");
      setNote({
        tone: (result.failed ?? 0) > 0 ? "error" : "ok",
        text: `${result.scheduled ?? 0} real email(s) scheduled with Resend, ${result.sent_now ?? 0} sent now, ${result.already_accepted ?? 0} previously accepted, ${result.awaiting_window ?? 0} awaiting the 29-day window.` +
          ((result.failed ?? 0) ? ` ${result.failed} failed; check the server logs.` : ""),
        mailbox: true,
      });
    } catch (err) {
      setNote({ tone: "error", text: err instanceof Error ? err.message : String(err) });
    } finally {
      setBusy(null);
    }
  };

  const count = picks.length;
  return (
    <section className="export" aria-labelledby="export-title">
      <h2 id="export-title" className="section__title">Calendar and reminders</h2>
      {deadlines.length > 0 ? (
        <p className="muted">
          {count === 0 ? "Select at least one dated deadline above to export." : <>{count} selected for calendar export.</>}
        </p>
      ) : null}
      {rentReminder ? <p className="muted">FinePrint can remind you about your next rent payment on {rentReminder.date}.</p> : null}
      {fp && (fp.calendar > 0 || fp.emails > 0) ? (
        <p className="muted small">
          FinePrint already has {fp.calendar} calendar reminder{fp.calendar === 1 ? "" : "s"} and {fp.emails} inbox reminder
          {fp.emails === 1 ? "" : "s"} for this scan. <a className="link" href="/mailbox">Open inbox →</a>
        </p>
      ) : null}
      <ReminderTimingFields
        value={prefs}
        onChange={setPrefs}
        disabled={busy !== null}
        askRentReminders={Boolean(rentReminder) || deadlines.some(isRentRelatedDeadline)}
      />
      <div className="export__actions">
        {google === null ? (
          <span className="muted">Checking Google Calendar…</span>
        ) : google.connected ? (
          <>
            <button type="button" className="btn btn--primary btn--sm" disabled={count === 0 || busy !== null} onClick={addToGoogle}>
              {busy === "add" ? "Adding…" : `Add ${count} to Google Calendar`}
            </button>
            <span className="muted">
              Connected{google.email ? ` as ${google.email}` : ""} ·{" "}
              <button type="button" className="link" onClick={disconnect} disabled={busy !== null}>Disconnect</button>
            </span>
          </>
        ) : (
          <button
            type="button"
            className="btn btn--primary btn--sm"
            disabled={busy !== null || !google.configured}
            onClick={connect}
            title={google.configured ? undefined : "Set GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET in .env, then restart next dev"}
          >
            {busy === "connect" ? "Waiting for Google…" : "Connect Google Calendar"}
          </button>
        )}
        <button type="button" className="btn btn--ghost btn--sm" disabled={count === 0 || busy !== null} onClick={() => void download()}>
          Download .ics (Outlook, Apple)
        </button>
        <button type="button" className="btn btn--ghost btn--sm" disabled={!remindersReady || busy !== null} onClick={() => void saveInboxOnly()}>
          {busy === "inbox" ? "Saving…" : "Save FinePrint inbox reminders"}
        </button>
        {realEmailEnabled ? (
          <button type="button" className="btn btn--primary btn--sm" disabled={!remindersReady || busy !== null} onClick={() => void scheduleRealEmails()}>
            {busy === "schedule" ? "Scheduling emails…" : "Schedule real emails"}
          </button>
        ) : null}
      </div>
      {google && !google.configured ? (
        <p className="muted small">
          Google Calendar needs <code>GOOGLE_CLIENT_ID</code> and <code>GOOGLE_CLIENT_SECRET</code> in{" "}
          <code>.env</code> / <code>apps/web/.env.local</code>, then a server restart. The .ics download still works without that.
        </p>
      ) : null}
      <p className={`calnote${note ? ` calnote--${note.tone}` : ""}`} role="status" aria-live="polite">
        {note?.text}
        {note?.openDate ? (
          <>
            {" "}
            <a className="link" href={`https://calendar.google.com/calendar/r/month/${note.openDate.split("-").map(Number).join("/")}`} target="_blank" rel="noreferrer">
              Open Google Calendar
            </a>
          </>
        ) : null}
        {note?.mailbox ? (
          <>
            {" "}
            <a className="link" href="/mailbox">Open FinePrint inbox →</a>
          </>
        ) : null}
      </p>
    </section>
  );
}
