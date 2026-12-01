import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import { isEmailConfigured, isoDay, sendReminderEmail } from "@/lib/outbound-email";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
let lastAttempt = 0;

/** Demonstrates Resend's independent timed delivery in two minutes. */
export async function POST(req: Request) {
  const url = new URL(req.url);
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
  if (process.env.NODE_ENV !== "development" || !trusted) {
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
