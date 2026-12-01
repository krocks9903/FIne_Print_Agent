import { NextResponse, type NextRequest } from "next/server";
import { getOrchestrator } from "@fineprint/agent";
import { unreadablePages } from "@fineprint/mcp-document";
import { buildReport } from "@/lib/report/model";
import { renderReport } from "@/lib/report/render";
import { getScanOwner } from "@/lib/scan-session";

export const runtime = "nodejs";

/**
 * GET /api/scans/:id/report: the analysis as a PDF report.
 * Built from the stored analysis and the document text, which stays on the server; only the
 * finished PDF is sent. No model is called.
 */
export async function GET(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const ownerId = getScanOwner(req);
  if (!ownerId) return NextResponse.json({ error: "session required" }, { status: 401 });
  const { id } = await ctx.params;
  const detail = await getOrchestrator().getScanDetail(id);
  if (!detail || detail.scan.owner_id !== ownerId) return NextResponse.json({ error: "scan not found" }, { status: 404 });
  if (detail.scan.status !== "done") {
    return NextResponse.json({ error: "The analysis has not finished, so there is no report yet." }, { status: 409 });
  }
  try {
    const model = buildReport(detail, { unreadable: detail.pages ? unreadablePages(detail.pages) : [] });
    const pdf = await renderReport(model);
    const base = detail.document.original_filename.replace(/\.pdf$/i, "").replace(/[^\w.-]+/g, "-").replace(/^-+|-+$/g, "") || "contract";
    return new Response(new Uint8Array(pdf), {
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `attachment; filename="${base}-FinePrint-report.pdf"`,
        "Content-Length": String(pdf.length),
        "Cache-Control": "private, no-store",
      },
    });
  } catch (err) {
    console.error("[report] failed", err);
    return NextResponse.json({ error: "The PDF report could not be created." }, { status: 500 });
  }
}
