import { NextResponse } from "next/server";
import { isEmailConfigured } from "@/lib/outbound-email";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Reports whether automatic email delivery is configured. */
export async function GET() {
  const enabled = 
    process.env.FINEPRINT_ENABLE_DUE_EMAILS === "true" && isEmailConfigured();
  return NextResponse.json({ enabled });
}
