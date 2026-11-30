import { NextResponse } from "next/server";
import {
  getOrchestrator,
  scheduleRemindersForScan,
  scheduleRemindersFromDatedPicks,
  type ReminderDatePick,
} from "@fineprint/agent";

export const runtime = "nodejs";

interface ReminderPostBody {
  /** UI-dated picks from CalendarPanel (Google / .ics). When present, these win. */
  picks?: ReminderDatePick[];
  /** Days before each deadline to remind (user-chosen). */
  leadDays?: number[];
  /** Reminder on the deadline day itself (default true). */
  includeDueDay?: boolean;
}

function sanitizeLeadDays(raw: unknown): number[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const days = [
    ...new Set(
      raw
        .map((n) => Number(n))
        .filter((n) => Number.isInteger(n) && n > 0 && n <= 365)
    ),
  ].sort((a, b) => b - a);
  return days;
}

/** Schedule inbox + calendar reminders for a finished scan's deadlines. */
export async function POST(
  req: Request,
  ctx: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await ctx.params;
    const detail = await getOrchestrator().getScanDetail(id);
    if (!detail) {
      return NextResponse.json({ error: "scan not found" }, { status: 404 });
    }
    if (detail.scan.status !== "done") {
      return NextResponse.json(
        { error: "scan must be done before scheduling reminders" },
        { status: 400 }
      );
    }

    let body: ReminderPostBody = {};
    try {
      body = (await req.json()) as ReminderPostBody;
    } catch {
      body = {};
    }

    const leadDays = sanitizeLeadDays(body.leadDays);
    const includeDueDay =
      typeof body.includeDueDay === "boolean" ? body.includeDueDay : undefined;

    if (Array.isArray(body.picks) && body.picks.length > 0) {
      const quoteByTitle = new Map(
        detail.findings.map((f) => [f.plain_english.slice(0, 120), f.quote] as const)
      );
      const picks: ReminderDatePick[] = body.picks.map((p) => ({
        title: String(p.title ?? "").trim(),
        date: String(p.date ?? "").trim(),
        quote: p.quote ?? quoteByTitle.get(String(p.title ?? "").trim().slice(0, 120)),
      }));
      const result = await scheduleRemindersFromDatedPicks({
        picks,
        related_scan_id: id,
        source: "document_scan",
        leadDays,
        includeDueDay,
      });
      return NextResponse.json(result);
    }

    const pageText = detail.pages?.map((p) => p.text).join("\n");
    const result = await scheduleRemindersForScan(id, detail.findings, {
      documentName: detail.document.original_filename,
      pageText,
      leadDays,
      includeDueDay,
    });

    return NextResponse.json(result);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return NextResponse.json({ error: message }, { status: 400 });
  }
}

export async function GET(
  _req: Request,
  ctx: { params: Promise<{ id: string }> }
) {
  const { id } = await ctx.params;
  const { getMailboxStore } = await import("@fineprint/mcp-mailbox");
  const store = getMailboxStore();
  const events = (await store.listCalendar()).filter(
    (e) => e.related_scan_id === id
  );
  const emails = (await store.listReminders()).filter((m) =>
    m.thread_id.includes(id)
  );
  return NextResponse.json({ calendar_events: events, reminder_emails: emails });
}
