import { NextResponse, type NextRequest } from "next/server";
import { getMailboxStore } from "@fineprint/mcp-mailbox";
import { getStore } from "@fineprint/agent";
import { getScanOwner } from "@/lib/scan-session";
import { isLocalDemo, isSameOrigin } from "@/lib/request-origin";
import { isEmailConfigured } from "@/lib/outbound-email";
import { approveScanEvents, processApprovedEvents } from "@/lib/real-email-scheduler";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Explicit opt-in for real email in the local demo. */
export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  if (!isLocalDemo(req) || !isSameOrigin(req)) {
    return NextResponse.json({ error: "Only the local demo can opt in to real email." }, { status: 403 });
  }
  if (process.env.FINEPRINT_ENABLE_DUE_EMAILS !== "true" || !isEmailConfigured()) {
    return NextResponse.json({ error: "Enable automatic email and configure Resend first." }, { status: 503 });
  }
  try {
    const { id } = await ctx.params;
    const ownerId = getScanOwner(req);
    if (!ownerId) return NextResponse.json({ error: "session required" }, { status: 401 });
    const scan = await getStore().getScan(id);
    if (!scan || scan.owner_id !== ownerId || scan.status !== "done") {
      return NextResponse.json({ error: "Completed scan not found." }, { status: 404 });
    }
    const body: { eventIds?: unknown } = await req.json().catch(() => ({})) ?? {};
    if (!Array.isArray(body.eventIds) || !body.eventIds.length) {
      return NextResponse.json({ error: "Choose reminder dates first." }, { status: 400 });
    }
    const selected = new Set<unknown>(body.eventIds);
    const events = (await getMailboxStore().listCalendar())
      .filter((e) => e.related_scan_id === id && selected.has(e.id));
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
