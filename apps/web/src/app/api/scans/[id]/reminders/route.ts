import { NextResponse, type NextRequest } from "next/server";
import {
  getOrchestrator,
  getStore,
  scheduleRemindersForScan,
  scheduleRemindersFromDatedPicks,
  type ReminderDatePick,
} from "@fineprint/agent";
import { getMailboxStore } from "@fineprint/mcp-mailbox";
import { isIsoDate } from "@/lib/calendar/schedule";
import { getScanOwner } from "@/lib/scan-session";

export const runtime = "nodejs";

interface ReminderPostBody {
  /** Deadlines dated in Overview or Timeline. Omit to extract dates from the scan. */
  picks?: ReminderDatePick[];
  /** Days before each deadline to remind (user-chosen). */
  leadDays?: number[];
  /** Reminder on the deadline day itself (default true). */
  includeDueDay?: boolean;
  includeRentReminders?: boolean;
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
  req: NextRequest,
  ctx: { params: Promise<{ id: string }> }
) {
  const ownerId = getScanOwner(req);
  if (!ownerId) return NextResponse.json({ error: "session required" }, { status: 401 });
  try {
    const { id } = await ctx.params;
    const detail = await getOrchestrator().getScanDetail(id);
    if (!detail || detail.scan.owner_id !== ownerId) {
      return NextResponse.json({ error: "scan not found" }, { status: 404 });
    }
    if (detail.scan.status !== "done") {
      return NextResponse.json(
        { error: "scan must be done before scheduling reminders" },
        { status: 400 }
      );
    }

    const body = (await req.json().catch(() => null) ?? {}) as ReminderPostBody;

    const leadDays = sanitizeLeadDays(body.leadDays);
    const includeDueDay =
      typeof body.includeDueDay === "boolean" ? body.includeDueDay : undefined;

    if (Array.isArray(body.picks)) {
      const quoteByTitle = new Map(
        detail.findings.map((f) => [f.plain_english.slice(0, 120), f.quote] as const)
      );
      const picks: ReminderDatePick[] = body.picks.flatMap((p) => {
        if (!p || typeof p.title !== "string" || !isIsoDate(p.date)) return [];
        const title = p.title.trim();
        const quote = typeof p.quote === "string" ? p.quote : quoteByTitle.get(title.slice(0, 120));
        return title ? [{ title, date: p.date, quote }] : [];
      });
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
      includeRentReminders: body.includeRentReminders !== false,
    });

    return NextResponse.json(result);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return NextResponse.json({ error: message }, { status: 400 });
  }
}

export async function GET(
  req: NextRequest,
  ctx: { params: Promise<{ id: string }> }
) {
  const ownerId = getScanOwner(req);
  if (!ownerId) return NextResponse.json({ error: "session required" }, { status: 401 });
  const { id } = await ctx.params;
  const scan = await getStore().getScan(id);
  if (!scan || scan.owner_id !== ownerId) return NextResponse.json({ error: "scan not found" }, { status: 404 });
  const store = getMailboxStore();
  const events = (await store.listCalendar()).filter(
    (e) => e.related_scan_id === id
  );
  const emails = (await store.listReminders()).filter((m) =>
    m.thread_id === "thr_reminder_" + id
  );
  return NextResponse.json({ calendar_events: events, reminder_emails: emails }, {
    headers: { "Cache-Control": "private, no-store" },
  });
}
