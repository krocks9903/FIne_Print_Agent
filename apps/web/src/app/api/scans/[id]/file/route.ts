import { NextRequest, NextResponse } from "next/server";
import { getStore } from "@fineprint/agent";
import { getScanOwner } from "@/lib/scan-session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET /api/scans/:id/file: the analyzed PDF itself, for the scan's owner only, so Contract Review
 * can show the original document after a reload (the browser's own copy is gone by then). The
 * viewer covers redacted values on screen; the file is the original, unchanged.
 */
export async function GET(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const ownerId = getScanOwner(req);
  if (!ownerId) {
    return NextResponse.json({ error: "session required" }, { status: 401 });
  }
  const { id } = await ctx.params;
  const store = getStore();
  const scan = await store.getScan(id);
  // Unknown and other users' scans look identical to the caller.
  if (!scan || scan.owner_id !== ownerId) {
    return NextResponse.json({ error: "scan not found" }, { status: 404 });
  }
  let pdf: Buffer;
  try {
    pdf = await store.readPdf(scan.document_id);
  } catch {
    return NextResponse.json({ error: "file not found" }, { status: 404 });
  }
  return new NextResponse(new Uint8Array(pdf), {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Length": String(pdf.length),
      "Content-Disposition": "inline",
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
