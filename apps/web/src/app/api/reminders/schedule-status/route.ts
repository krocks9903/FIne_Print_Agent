import { NextResponse } from "next/server";
import { isLocalDemo } from "@/lib/request-origin";
import { isEmailConfigured } from "@/lib/outbound-email";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Local demo only. Do not expose a real-email trigger in public deployments. */
export async function GET(req: Request) {
  const enabled = isLocalDemo(req) &&
    process.env.FINEPRINT_ENABLE_DUE_EMAILS === "true" && isEmailConfigured();
  return NextResponse.json({ enabled });
}
