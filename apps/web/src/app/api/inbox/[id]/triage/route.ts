import { NextResponse, type NextRequest } from "next/server";
import { getStore, triageEmail } from "@fineprint/agent";
import { getMailboxStore } from "@fineprint/mcp-mailbox";
import { getOrCreateScanOwner, reminderScanId, setScanSessionCookie } from "@/lib/scan-session";

export const runtime = "nodejs";

export async function POST(
  req: NextRequest,
  ctx: { params: Promise<{ id: string }> }
): Promise<Response> {
  const { id } = await ctx.params;
  try {
    const ownerId = getOrCreateScanOwner(req);
    const message = await getMailboxStore().getEmail(id);
    const scanId = message && reminderScanId(message.thread_id);
    const scan = scanId ? await getStore().getScan(scanId) : null;
    if (!message || (scanId && (!scan || scan.owner_id !== ownerId))) {
      return NextResponse.json({ error: "not found" }, { status: 404 });
    }
    const body = await req.json().catch(() => ({}));
    const scanAttachments = body.scanAttachments !== false;
    const result = await triageEmail(id, {
      scanAttachments,
      ownerId,
    });
    const response = NextResponse.json(result, { headers: { "Cache-Control": "private, no-store" } });
    setScanSessionCookie(response, ownerId);
    return response;
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
