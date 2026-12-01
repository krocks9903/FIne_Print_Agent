import { NextResponse, type NextRequest } from "next/server";
import { redactSensitiveText } from "@fineprint/shared";
import { getMailboxStore } from "@fineprint/mcp-mailbox";
import { reminderScanId, visibleScanIds } from "@/lib/scan-session";

export const runtime = "nodejs";

export async function GET(req: NextRequest) {
  const url = new URL(req.url);
  const query = url.searchParams.get("q") ?? "";
  const [messages, scanIds] = await Promise.all([getMailboxStore().listEmails(query), visibleScanIds(req)]);
  const visible = messages.filter((m) => {
    const id = reminderScanId(m.thread_id);
    return !id || scanIds.has(id);
  });
  return NextResponse.json({
    query,
    messages: visible.map((m) => ({
      id: m.id,
      from: redactSensitiveText(m.from).text,
      subject: redactSensitiveText(m.subject).text,
      received_at: m.received_at,
      snippet: redactSensitiveText(m.snippet).text,
      labels: m.labels,
      attachment_count: m.attachments.length,
    })),
  }, { headers: { "Cache-Control": "private, no-store" } });
}
