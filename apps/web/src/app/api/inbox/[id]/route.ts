import { NextResponse, type NextRequest } from "next/server";
import { redactSensitiveText } from "@fineprint/shared";
import { getMailboxStore } from "@fineprint/mcp-mailbox";
import { getStore } from "@fineprint/agent";
import { getScanOwner, reminderScanId } from "@/lib/scan-session";

export const runtime = "nodejs";

export async function GET(
  req: NextRequest,
  ctx: { params: Promise<{ id: string }> }
) {
  const { id } = await ctx.params;
  const message = await getMailboxStore().getEmail(id);
  const scanId = message && reminderScanId(message.thread_id);
  const ownerId = scanId ? getScanOwner(req) : null;
  const scan = scanId && ownerId ? await getStore().getScan(scanId) : null;
  if (!message || (scanId && (!scan || scan.owner_id !== ownerId))) {
    return NextResponse.json({ error: "not found" }, { status: 404 });
  }
  return NextResponse.json({
    ...message,
    from: redactSensitiveText(message.from).text,
    to: message.to.map((t) => redactSensitiveText(t).text),
    subject: redactSensitiveText(message.subject).text,
    snippet: redactSensitiveText(message.snippet).text,
    body_text: redactSensitiveText(message.body_text).text,
  }, { headers: { "Cache-Control": "private, no-store" } });
}
