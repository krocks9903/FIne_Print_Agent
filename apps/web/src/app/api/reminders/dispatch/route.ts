import { timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { getMailboxStore } from "@fineprint/mcp-mailbox";
import { isEmailConfigured } from "@/lib/outbound-email";
import { processApprovedEvents } from "@/lib/real-email-scheduler";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Protected daily job: send due reminders and pre-schedule approved future events. */
export async function GET(req: Request) {
  const secret = process.env.CRON_SECRET ?? "";
  const actual = Buffer.from(req.headers.get("authorization") ?? "");
  const expected = Buffer.from(`Bearer ${secret}`);
  if (!secret || actual.length !== expected.length || !timingSafeEqual(actual, expected)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (process.env.FINEPRINT_ENABLE_DUE_EMAILS !== "true" || !isEmailConfigured()) {
    return NextResponse.json({ error: "Scheduled sending is disabled or not configured." }, { status: 503 });
  }
  try {
    const events = await getMailboxStore().listCalendar();
    const result = await processApprovedEvents(events, { max: 12 });
    return NextResponse.json(result, { status: result.failed ? 502 : 200 });
  } catch (err) {
    console.error("FinePrint cron failed:", err instanceof Error ? err.message : "Unknown error");
    return NextResponse.json({ error: "Reminder scheduler failed. Check server logs." }, { status: 500 });
  }
}
