import { NextResponse } from "next/server";
import { isLocalDemo, isSameOrigin } from "@/lib/request-origin";
import { getMailboxStore } from "@fineprint/mcp-mailbox";
import { isEmailConfigured, isoDay, sendReminderEmail } from "@/lib/outbound-email";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

let lastAttempt = 0;

/** Configuration/status check (never returns credentials or full recipient). */
export async function GET(req: Request) {
  return NextResponse.json({ available: isLocalDemo(req) && isEmailConfigured() });
}

/** Explicitly clicked local-only send. Not accessible on public deployments. */
export async function POST(req: Request) {
  if (!isLocalDemo(req)) {
    return NextResponse.json({ error: "Test sending is only enabled on localhost in development." }, { status: 403 });
  }
  if (req.headers.has("origin") && !isSameOrigin(req)) {
    return NextResponse.json({ error: "Invalid request origin." }, { status: 403 });
  }
  if (!isEmailConfigured()) {
    return NextResponse.json({ error: "Configure Resend email settings in .env.local first." }, { status: 503 });
  }
  // A simple local demo throttle: no more than one attempt per minute per process.
  if (Date.now() - lastAttempt < 60_000) {
    return NextResponse.json({ error: "Please wait one minute before another test email." }, { status: 429 });
  }
  lastAttempt = Date.now();
  try {
    const events = await getMailboxStore().listCalendar();
    const soonest = events.find((event) => event.starts_at.slice(0, 10) >= isoDay());
    const result = await sendReminderEmail({
      id: `manual-test-${Math.floor(lastAttempt / 60000)}`,
      title: soonest ? `Test: ${soonest.title}` : "FinePrint test delivery",
      starts_at: soonest?.starts_at ?? isoDay(),
    });
    return NextResponse.json({ success: true, provider_id: result.id, recipient: result.recipient });
  } catch (error) {
    lastAttempt = 0;
    const message = error instanceof Error ? error.message : "Could not deliver email.";
    return NextResponse.json({ error: message }, { status: 502 });
  }
}
