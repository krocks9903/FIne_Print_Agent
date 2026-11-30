import { NextResponse } from "next/server";
import { redactCalendarFields, redactSensitiveText } from "@fineprint/shared";
import { getMailboxStore } from "@fineprint/mcp-mailbox";

export const runtime = "nodejs";

export async function GET() {
  const events = await getMailboxStore().listCalendar();
  return NextResponse.json({
    events: events.map((e) => redactCalendarFields(e)),
  });
}

export async function POST(req: Request) {
  try {
    const body = await req.json();
    if (!body?.title || !body?.starts_at) {
      return NextResponse.json(
        { error: "title and starts_at required" },
        { status: 400 }
      );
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
