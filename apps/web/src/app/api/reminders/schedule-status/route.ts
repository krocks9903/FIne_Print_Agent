import { NextResponse } from "next/server";
import { isEmailConfigured } from "@/lib/outbound-email";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Local demo only. Do not expose a real-email trigger in public deployments. */
export async function GET(req: Request) {
  const host = new URL(req.url).hostname;
  const enabled = process.env.NODE_ENV === "development" &&
    (host === "localhost" || host === "127.0.0.1") &&
    process.env.FINEPRINT_ENABLE_DUE_EMAILS === "true" && isEmailConfigured();
  return NextResponse.json({ enabled });
}
