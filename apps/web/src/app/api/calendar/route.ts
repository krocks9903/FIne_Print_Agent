import { NextResponse, type NextRequest } from "next/server";
import { redactCalendarFields, redactSensitiveText } from "@fineprint/shared";
import { getMailboxStore } from "@fineprint/mcp-mailbox";
import { visibleScanIds } from "@/lib/scan-session";

export const runtime = "nodejs";

export async function GET(req: NextRequest) {
  const [events, scanIds] = await Promise.all([getMailboxStore().listCalendar(), visibleScanIds(req)]);
  return NextResponse.json({
    events: events.filter((e) => !e.related_scan_id || scanIds.has(e.related_scan_id)).map((e) => redactCalendarFields(e)),
  }, { headers: { "Cache-Control": "private, no-store" } });
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    if (!body?.title || !body?.starts_at) {
      return NextResponse.json(
        { error: "title and starts_at required" },
        { status: 400 }
      );
    }
    if (body.related_scan_id && !(await visibleScanIds(req)).has(body.related_scan_id)) {
      return NextResponse.json({ error: "scan not found" }, { status: 404 });
    }
    const scrubbed = redactCalendarFields({
      title: String(body.title),
      quote: body.quote ? String(body.quote) : undefined,
      notes: body.notes ? String(body.notes) : undefined,
    });
    const event = await getMailboxStore().proposeCalendarEvent({
      title: scrubbed.title ?? redactSensitiveText(String(body.title)).text,
      starts_at: body.starts_at,
      all_day: body.all_day ?? true,
      source: body.source ?? "manual",
      quote: scrubbed.quote,
      notes: scrubbed.notes,
      related_email_id: body.related_email_id,
      related_scan_id: body.related_scan_id,
    });
    return NextResponse.json(redactCalendarFields(event));
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
