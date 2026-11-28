"use client";

import { useCallback, useEffect, useState } from "react";
import { CALENDAR_CHANNEL, eventsForPicks, type CalendarPick } from "@/lib/calendar/events";
import { buildIcs } from "@/lib/calendar/ics";
import type { CalendarAnchors } from "@/lib/calendar/schedule";
import type { DeadlineItem } from "@/lib/deadlines";
import type { ViewFinding } from "@/lib/findings";

interface Props {
  scanId: string;
  docHash: string;
  fileName: string;
  findings: ViewFinding[];
  deadlines: DeadlineItem[];
  anchors: CalendarAnchors;
  picks: CalendarPick[];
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
}

/** Calendar export: Google Calendar sync and an .ics download that needs no sign-in. */
export function CalendarExport({ scanId, docHash, fileName, findings, deadlines, anchors, picks }: Props) {
  const [google, setGoogle] = useState<GoogleStatus | null>(null);
  const [busy, setBusy] = useState<"connect" | "add" | "disconnect" | null>(null);
  const [note, setNote] = useState<Note | null>(null);

  const refresh = useCallback(async () => {
    try {
      const res = await fetch("/api/calendar/status", { cache: "no-store" });
      const body = (await res.json()) as { google: GoogleStatus };
      setGoogle(body.google);
    } catch {
      setGoogle({ configured: false, connected: false, email: null });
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
      setNote({
        tone: failed.length ? "error" : "ok",
        text: `${parts.length ? `${parts.join(", ")}.` : ""}${failed.length ? ` ${failed.length} failed: ${failed[0].error}` : ""}`.trim(),
        openDate: [...picks].sort((a, b) => a.date.localeCompare(b.date))[0]?.date,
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

  const download = () => {
    const { events } = eventsForPicks({ findings, deadlines, anchors, picks, fileName, docHash });
    const url = URL.createObjectURL(new Blob([buildIcs(events)], { type: "text/calendar;charset=utf-8" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = `${fileName.replace(/\.pdf$/i, "") || "fineprint"}-deadlines.ics`;
    a.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const count = picks.length;
  return (
    <section className="export" aria-labelledby="export-title">
      <h2 id="export-title" className="section__title">Add deadlines to your calendar</h2>
      <p className="muted">
        Each selected deadline becomes an all-day event with reminders two weeks and three days ahead (the day before, for monthly payments).
        {count === 0 ? " Select at least one dated deadline above." : ` ${count} selected.`}
      </p>
      <div className="export__actions">
        {google === null ? (
          <span className="muted">Checking Google Calendar…</span>
        ) : !google.configured ? null : google.connected ? (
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
          <button type="button" className="btn btn--primary btn--sm" disabled={busy !== null} onClick={connect}>
            {busy === "connect" ? "Waiting for Google…" : "Connect Google Calendar"}
          </button>
        )}
        <button type="button" className="btn btn--ghost btn--sm" disabled={count === 0} onClick={download}>
          Download .ics (Outlook, Apple)
        </button>
      </div>
      {google && !google.configured ? <p className="muted small">Google Calendar linking isn&rsquo;t set up on this server; the .ics file works with any calendar app.</p> : null}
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
      </p>
    </section>
  );
}
