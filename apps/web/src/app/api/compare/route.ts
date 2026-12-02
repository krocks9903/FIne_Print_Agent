import { NextResponse } from "next/server";
import { getOrchestrator } from "@fineprint/agent";
import { unreadablePages } from "@fineprint/mcp-document";
import { compareDocuments, pairedOnly } from "@/lib/compare";

export const runtime = "nodejs";

const DEMO_OWNER = process.env.DEMO_OWNER_ID ?? "00000000-0000-4000-8000-000000000001";

/**
 * GET /api/compare?base=<scanId>&other=<scanId>
 * Compares two finished analyses owned by the same user. Page text is used here, on the server, to
 * check unmatched clauses against the other document; the response carries only quotes and the
 * matched sentences, never whole pages.
 */
export async function GET(req: Request) {
  const url = new URL(req.url);
  const baseId = url.searchParams.get("base");
  const otherId = url.searchParams.get("other");
  if (!baseId || !otherId) return NextResponse.json({ error: "base and other scan ids are required" }, { status: 400 });
  const orch = getOrchestrator();
  const [a, b] = await Promise.all([orch.getScanDetail(baseId), orch.getScanDetail(otherId)]);
  if (!a || !b) return NextResponse.json({ error: "scan not found" }, { status: 404 });
  if (a.scan.owner_id !== DEMO_OWNER || b.scan.owner_id !== DEMO_OWNER) {
    return NextResponse.json({ error: "scan not found" }, { status: 404 });
  }
  if (a.scan.status !== "done" || b.scan.status !== "done") {
    return NextResponse.json({ error: "both analyses must be finished" }, { status: 409 });
  }
  const pagesA = a.pages ?? [];
  const pagesB = b.pages ?? [];
  // Only clauses found in both documents are shown; one-sided clauses are left out.
  const result = pairedOnly(compareDocuments(
    { name: a.document.original_filename, findings: a.findings, pages: pagesA, unreadablePages: unreadablePages(pagesA) },
    { name: b.document.original_filename, findings: b.findings, pages: pagesB, unreadablePages: unreadablePages(pagesB) }
  ));
  return NextResponse.json(result);
}
