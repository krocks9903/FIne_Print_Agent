import { NextRequest, NextResponse } from "next/server";
import { getOrchestrator } from "@fineprint/agent";
import { unreadablePages } from "@fineprint/mcp-document";
import { getScanOwner } from "@/lib/scan-session";

export const runtime = "nodejs";
export async function GET(
  req: NextRequest,
  ctx: { params: Promise<{ id: string }> }
) {
  const ownerId = getScanOwner(req);
  if (!ownerId) {
    return NextResponse.json({ error: "session required" }, { status: 401 });
  }
  const { id } = await ctx.params;
  const detail = await getOrchestrator().getScanDetail(id);
  // Unknown and other users' scans look identical to the caller.
  if (!detail || detail.scan.owner_id !== ownerId) {
    return NextResponse.json({ error: "scan not found" }, { status: 404 });
  }
  const { pages, ...rest } = detail;
  return NextResponse.json({
    ...rest,
    page_count: pages?.length ?? 0,
    // Never return server filesystem paths or ownership identifiers to the browser.
    document: { ...detail.document, storage_path: undefined, owner_id: undefined },
    scan: { ...detail.scan, owner_id: undefined },
    unreadable_pages: pages ? unreadablePages(pages) : [],
    ocr_pages: pages ? pages.filter((p) => p.ocr).map((p) => p.page) : [],
    // Only box coordinates go to the browser, never the page text.
    ocr_redactions: Object.fromEntries(
      (pages ?? []).filter((p) => p.redact_boxes?.length).map((p) => [p.page, p.redact_boxes])
    ),
  }, { headers: { "Cache-Control": "private, no-store" } });
}
