import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import { isEmailConfigured, isoDay, sendReminderEmail } from "@/lib/outbound-email";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
let lastAttempt = 0;

/** Demonstrates Resend's independent timed delivery in two minutes. */
export async function POST(req: Request) {
  const url = new URL(req.url);
  if (process.env.NODE_ENV !== "development" ||
      !["localhost", "127.0.0.1"].includes(url.hostname) ||
      req.headers.get("origin") !== url.origin) {
    return NextResponse.json({ error: "Scheduled test is local-only." }, { status: 403 });
  }
  if (!isEmailConfigured()) return NextResponse.json({ error: "Configure Resend first." }, { status: 503 });
  if (Date.now() - lastAttempt < 60_000) {
    return NextResponse.json({ error: "Wait one minute between scheduled tests." }, { status: 429 });
  }
  lastAttempt = Date.now();
  try {
    const when = new Date(Date.now() + 2 * 60_000).toISOString();
    const accepted = await sendReminderEmail({
      id: `scheduled-test-${randomUUID()}`,
      title: "Scheduled email delivery test",
      starts_at: isoDay(new Date(when)),
    }, when);
    return NextResponse.json({
      accepted: true, provider_id: accepted.id, recipient: accepted.recipient,
      scheduled_for: when,
    });
  } catch (err) {
    lastAttempt = 0;
    return NextResponse.json({ error: err instanceof Error ? err.message : "Could not schedule test." }, { status: 502 });
  }
}
