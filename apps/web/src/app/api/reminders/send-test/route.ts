import { NextResponse } from "next/server";
import { getMailboxStore } from "@fineprint/mcp-mailbox";
import { isEmailConfigured, isoDay, sendReminderEmail } from "@/lib/outbound-email";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

let lastAttempt = 0;

function localDemo(req: Request): boolean {
  const hostname = new URL(req.url).hostname;
  return process.env.NODE_ENV === "development" &&
    (hostname === "localhost" || hostname === "127.0.0.1");
}

/** Configuration/status check (never returns credentials or full recipient). */
export async function GET(req: Request) {
  return NextResponse.json({ available: localDemo(req) && isEmailConfigured() });
}

/** Explicitly clicked local-only send. Not accessible on public deployments. */
export async function POST(req: Request) {
  if (!localDemo(req)) {
    return NextResponse.json({ error: "Test sending is only enabled on localhost in development." }, { status: 403 });
  }
  // Use the actual Host header for same-origin verification; req.url may
  // resolve to an internal server address behind a local dev proxy.
  const origin = req.headers.get("origin");
  const host = req.headers.get("host");
  let trusted = false;
  try {
    if (origin && host) {
      const parsed = new URL(origin);
      const h = parsed.hostname;
      const lan = /^192\.168\.\d{1,3}\.\d{1,3}$/.test(h) ||
        /^10\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(h) ||
        /^172\.(1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3}$/.test(h);
      trusted = parsed.protocol === "http:" &&
        (["localhost", "127.0.0.1"].includes(h) || lan) &&
        parsed.host === host;
    }
  } catch { /* malformed Origin is rejected */ }
  if (!trusted) {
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
