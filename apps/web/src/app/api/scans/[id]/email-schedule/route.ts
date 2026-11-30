import { NextResponse } from "next/server";
import { getMailboxStore } from "@fineprint/mcp-mailbox";
import { getOrchestrator } from "@fineprint/agent";
import { isEmailConfigured } from "@/lib/outbound-email";
import { approveScanEvents, processApprovedEvents } from "@/lib/real-email-scheduler";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Explicit opt-in for the local one-user demo only.
 * The upstream mailbox branch has no production scan ownership guard here;
 * never enable this browser-triggered endpoint in production without one.
 */
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const url = new URL(req.url);
  if (process.env.NODE_ENV !== "development" ||
      !["localhost", "127.0.0.1"].includes(url.hostname) ||
      req.headers.get("origin") !== url.origin) {
    return NextResponse.json({ error: "Only the local demo can opt in to real email." }, { status: 403 });
  }
  if (process.env.FINEPRINT_ENABLE_DUE_EMAILS !== "true" || !isEmailConfigured()) {
    return NextResponse.json({ error: "Enable automatic email and configure Resend first." }, { status: 503 });
  }
  try {
    const { id } = await ctx.params;
    const scan = await getOrchestrator().getScanDetail(id);
    if (!scan || scan.scan.status !== "done") {
      return NextResponse.json({ error: "Completed scan not found." }, { status: 404 });
    }
    const events = (await getMailboxStore().listCalendar()).filter((e) => e.related_scan_id === id);
    if (!events.length) {
      return NextResponse.json({ error: "Save FinePrint inbox reminders for this scan first." }, { status: 400 });
    }
    const approved = await approveScanEvents(id, events);
    const result = await processApprovedEvents(events, { scanId: id, max: 12 });
    return NextResponse.json({ opted_in: approved, ...result }, { status: result.failed ? 502 : 200 });
  } catch (err) {
    console.error("FinePrint opt-in failed:", err instanceof Error ? err.message : "Unknown error");
    return NextResponse.json({ error: "Could not schedule. Check server logs." }, { status: 500 });
  }
}
