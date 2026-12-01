/**
 * Schedule email + calendar reminders from scan findings or free text.
 * Local mailbox only — never sends external mail (demo / fixture path).
 */

import { randomUUID } from "node:crypto";
import type {
  CalendarEvent,
  EmailMessage,
  ReminderScheduleResult,
  RiskFinding,
} from "@fineprint/shared";
import { redactSensitiveText } from "@fineprint/shared";
import { getMailboxStore } from "@fineprint/mcp-mailbox";
import { extractDeadlineEvents } from "./deadlines.js";

/** Days before a deadline to drop lead-time calendar reminders. */
export const DEFAULT_LEAD_DAYS = [14, 7, 1] as const;

const NOTICE_TYPES = new Set([
  "notice_window",
  "auto_renewal",
  "early_termination",
  "late_fee",
  "deposit_forfeiture",
  "fee_trap",
  "payment_obligation",
]);

function shiftIsoDate(isoDate: string, deltaDays: number): string | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(isoDate);
  if (!m) return null;
  const dt = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  dt.setUTCDate(dt.getUTCDate() + deltaDays);
  return dt.toISOString().slice(0, 10);
}

function todayIso(now = new Date()): string {
  return now.toISOString().slice(0, 10);
}

function findingsCorpus(findings: RiskFinding[]): string {
  return findings
    .filter((f) => NOTICE_TYPES.has(f.risk_type))
    .map((f) => `${f.plain_english} ${f.quote}`)
    .join("\n");
}

function buildReminderEmail(opts: {
  title: string;
  deadline: string;
  quote?: string;
  scanId?: string;
  emailId?: string;
  leadLabel?: string;
  /** e.g. "14d" — keeps subjects unique so lead emails do not overwrite each other. */
  leadTag?: string;
}): Omit<EmailMessage, "id"> {
  const when = opts.leadLabel ?? `on ${opts.deadline}`;
  const tag = opts.leadTag ? ` (${opts.leadTag})` : "";
  const body = [
    "FinePrint reminder",
    "",
    `Action needed ${when}: ${opts.title}`,
    opts.quote ? `Quoted from your document: "${opts.quote}"` : null,
    "",
    `Deadline date: ${opts.deadline}`,
    opts.scanId ? `Related scan: ${opts.scanId}` : null,
    "",
    "This message stays in your FinePrint inbox (demo). Nothing was sent externally.",
  ]
    .filter(Boolean)
    .join("\n");

  return {
    thread_id: opts.scanId
      ? `thr_reminder_${opts.scanId}`
      : opts.emailId
        ? `thr_reminder_${opts.emailId}`
        : `thr_reminder_${randomUUID()}`,
    from: "reminders@fineprint.local",
    to: ["you@fineprint.local"],
    subject: `Reminder${tag}: ${opts.title} (${opts.deadline})`,
    received_at: new Date().toISOString(),
    snippet: `Action needed ${when}: ${opts.title}`,
    body_text: body,
    labels: ["reminder", "renewal_or_deadline"],
    attachments: [],
  };
}

export interface ScheduleRemindersInput {
  text?: string;
  findings?: RiskFinding[];
  related_scan_id?: string;
  related_email_id?: string;
  source?: CalendarEvent["source"];
  titlePrefix?: string;
  /** Lead times (days before deadline). Empty = no lead reminders. */
  leadDays?: readonly number[];
  /** When true, skip creating inbox reminder emails. */
  calendarOnly?: boolean;
  /** Create an inbox reminder on the deadline day (default true). */
  includeDueDay?: boolean;
  includeRentReminders?: boolean;
}

/** Explicit deadline chosen in the UI (Google Calendar / .ics picks). */
export interface ReminderDatePick {
  title: string;
  date: string; // YYYY-MM-DD
  quote?: string;
}

/**
 * Persist calendar events + inbox reminder emails for dated deadlines in text/findings.
 */
export async function scheduleEmailReminders(
  input: ScheduleRemindersInput
): Promise<ReminderScheduleResult> {
  const mailbox = getMailboxStore();
  const leadDays = input.leadDays ?? DEFAULT_LEAD_DAYS;
  const includeDueDay = input.includeDueDay !== false;
  const skipped: string[] = [];
  const calendar_events: CalendarEvent[] = [];
  const reminder_emails: EmailMessage[] = [];

  if (!includeDueDay && leadDays.length === 0 && !input.calendarOnly) {
    skipped.push("Choose at least one reminder time (due day and/or days before).");
    return { calendar_events, reminder_emails, skipped };
  }

  const corpus = [input.text ?? "", findingsCorpus(input.findings ?? [])]
    .filter(Boolean)
    .join("\n");

  if (!corpus.trim()) {
    skipped.push("No deadline text or notice findings to schedule.");
    return { calendar_events, reminder_emails, skipped };
  }

  const drafts = extractDeadlineEvents(corpus, {
    related_scan_id: input.related_scan_id,
    related_email_id: input.related_email_id,
    source: input.source ?? (input.related_scan_id ? "document_scan" : "email"),
    titlePrefix: input.titlePrefix,
    includePayment: input.includeRentReminders,
  });

  if (drafts.length === 0) {
    // Relative notice windows (e.g. "60 days") with no calendar date still get an inbox note.
    const noticeFindings = (input.findings ?? []).filter((f) =>
      (input.includeRentReminders !== false || (f.risk_type !== "payment_obligation" && f.risk_type !== "late_fee")) &&
      /notice|renew|days/i.test(`${f.risk_type} ${f.quote}`)
    );
    if (noticeFindings.length && !input.calendarOnly) {
      for (const f of noticeFindings.slice(0, 3)) {
        const email = await mailbox.addEmail({
          ...buildReminderEmail({
            title: f.plain_english.slice(0, 80),
            deadline: "see clause",
            quote: f.quote,
            scanId: input.related_scan_id,
            emailId: input.related_email_id,
            leadLabel: "when your notice window opens",
          }),
          subject: `Reminder: ${f.risk_type.replaceAll("_", " ")} — check notice timing`,
        });
        reminder_emails.push(email);
      }
    } else {
      skipped.push("No dated deadlines found in quotes or email body.");
    }
    return { calendar_events, reminder_emails, skipped };
  }

  for (const draft of drafts) {
    const deadline = draft.starts_at.slice(0, 10);
    const saved = await persistDeadlineReminders({
      title: draft.title,
      deadline,
      quote: draft.quote,
      source: draft.source,
      related_scan_id: input.related_scan_id ?? draft.related_scan_id,
      related_email_id: input.related_email_id ?? draft.related_email_id,
      notes:
        draft.notes ??
        (input.related_scan_id
          ? `From document scan ${input.related_scan_id}`
          : undefined),
      leadDays,
      calendarOnly: input.calendarOnly,
      includeDueDay,
    });
    calendar_events.push(...saved.calendar_events);
    reminder_emails.push(...saved.reminder_emails);
  }

  return { calendar_events, reminder_emails, skipped };
}

/**
 * Schedule FinePrint inbox + local calendar reminders from UI-dated picks
 * (same dates the user sent to Google Calendar or downloaded as .ics).
 */
export async function scheduleRemindersFromDatedPicks(opts: {
  picks: ReminderDatePick[];
  related_scan_id: string;
  source?: CalendarEvent["source"];
  leadDays?: readonly number[];
  calendarOnly?: boolean;
  includeDueDay?: boolean;
}): Promise<ReminderScheduleResult> {
  const skipped: string[] = [];
  const calendar_events: CalendarEvent[] = [];
  const reminder_emails: EmailMessage[] = [];
  const email_event_ids: string[] = [];
  const leadDays = opts.leadDays ?? DEFAULT_LEAD_DAYS;
  const includeDueDay = opts.includeDueDay !== false;
  const picks = opts.picks.filter((p) => /^\d{4}-\d{2}-\d{2}$/.test(p.date) && p.title.trim());

  if (picks.length === 0) {
    skipped.push("No dated deadlines selected to remind you about.");
    return { calendar_events, reminder_emails, skipped };
  }

  if (!includeDueDay && leadDays.length === 0 && !opts.calendarOnly) {
    skipped.push("Choose at least one reminder time (due day and/or days before).");
    return { calendar_events, reminder_emails, skipped };
  }

  for (const pick of picks) {
    const saved = await persistDeadlineReminders({
      title: pick.title.trim().slice(0, 120),
      deadline: pick.date,
      quote: pick.quote,
      source: opts.source ?? "document_scan",
      related_scan_id: opts.related_scan_id,
      notes: `From calendar picks for scan ${opts.related_scan_id}`,
      leadDays,
      calendarOnly: opts.calendarOnly,
      includeDueDay,
    });
    calendar_events.push(...saved.calendar_events);
    reminder_emails.push(...saved.reminder_emails);
    email_event_ids.push(...saved.email_event_ids);
  }

  return { calendar_events, reminder_emails, email_event_ids, skipped };
}

async function persistDeadlineReminders(opts: {
  title: string;
  deadline: string;
  quote?: string;
  source: CalendarEvent["source"];
  related_scan_id?: string;
  related_email_id?: string;
  notes?: string;
  leadDays: readonly number[];
  calendarOnly?: boolean;
  includeDueDay?: boolean;
}): Promise<ReminderScheduleResult & { email_event_ids: string[] }> {
  const mailbox = getMailboxStore();
  const email_event_ids: string[] = [];
  const calendar_events: CalendarEvent[] = [];
  const reminder_emails: EmailMessage[] = [];
  const today = todayIso();

  const title = redactSensitiveText(opts.title).text;
  const quote = opts.quote ? redactSensitiveText(opts.quote).text : undefined;
  const notes = opts.notes ? redactSensitiveText(opts.notes).text : undefined;

  const savedDeadline = await mailbox.proposeCalendarEvent({
    title,
    starts_at: opts.deadline,
    all_day: true,
    source: opts.source,
    related_scan_id: opts.related_scan_id,
    related_email_id: opts.related_email_id,
    quote,
    notes,
  });
  calendar_events.push(savedDeadline);

  for (const lead of opts.leadDays) {
    const leadDate = shiftIsoDate(opts.deadline, -lead);
    if (!leadDate || leadDate < today) continue;
    const leadEvent = await mailbox.proposeCalendarEvent({
      title: `Reminder (${lead}d): ${title}`,
      starts_at: leadDate,
      all_day: true,
      source: opts.source,
      related_scan_id: opts.related_scan_id,
      related_email_id: opts.related_email_id,
      quote,
      notes: `Lead reminder ${lead} day(s) before ${opts.deadline}`,
    });
    calendar_events.push(leadEvent);

    // Matching inbox email so "Email reminders" covers lead days, not only the deadline.
    if (!opts.calendarOnly) {
      const leadEmail = await mailbox.addEmail(
        buildReminderEmail({
          title,
          deadline: opts.deadline,
          quote,
          scanId: opts.related_scan_id,
          emailId: opts.related_email_id,
          leadTag: `${lead}d`,
          leadLabel: `in ${lead} day(s) — reminder date ${leadDate}`,
        })
      );
      reminder_emails.push(leadEmail);
      email_event_ids.push(leadEvent.id);
    }
  }

  if (!opts.calendarOnly && opts.includeDueDay !== false) {
    const email = await mailbox.addEmail(
      buildReminderEmail({
        title,
        deadline: opts.deadline,
        quote,
        scanId: opts.related_scan_id,
        emailId: opts.related_email_id,
        leadTag: "due",
      })
    );
    reminder_emails.push(email);
    email_event_ids.push(savedDeadline.id);
  }

  return { calendar_events, reminder_emails, email_event_ids, skipped: [] };
}

/** Convenience: schedule reminders for a finished scan's grounded findings. */
export async function scheduleRemindersForScan(
  scanId: string,
  findings: RiskFinding[],
  opts: {
    documentName?: string;
    pageText?: string;
    leadDays?: readonly number[];
    includeDueDay?: boolean;
    includeRentReminders?: boolean;
  } = {}
): Promise<ReminderScheduleResult> {
  return scheduleEmailReminders({
    findings,
    text: opts.pageText,
    related_scan_id: scanId,
    source: "document_scan",
    titlePrefix: opts.documentName?.slice(0, 40),
    leadDays: opts.leadDays,
    includeDueDay: opts.includeDueDay,
    includeRentReminders: opts.includeRentReminders,
  });
}
