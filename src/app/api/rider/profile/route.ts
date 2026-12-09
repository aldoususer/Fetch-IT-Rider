import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { getSession } from "@/lib/session";
import { requireRider, RiderError, riderErrorResponse } from "@/lib/rider-access";
import { getRiderProfile } from "@/lib/rider-profile";
import { parseRiderCoverage } from "@/lib/rider-coverage";
import { riderWriteIsSameOrigin } from "@/lib/local-demo-runtime";

export async function GET() {
  try {
    const session = await requireRider(await getSession());
    return NextResponse.json({ profile: await getRiderProfile(db, session.uid) }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) { return riderErrorResponse(error); }
}

export async function PATCH(request: NextRequest) {
  try {
    const session = await requireRider(await getSession());
    if (!await riderWriteIsSameOrigin(request, request.nextUrl.origin)) {
      throw new RiderError("This request is not allowed.", 403);
    }
    const body = await request.json().catch(() => null);
    const riderCoverageAreas = parseRiderCoverage(body?.coverageAreas);
    if (!riderCoverageAreas) throw new RiderError("Choose at least one valid service area.", 400);
    const saved = await db.user.updateMany({
      where: { id: session.uid, role: "RIDER", isBanned: false },
      data: { riderCoverageAreas },
    });
    if (!saved.count) throw new RiderError("Rider account unavailable.", 403);
    return NextResponse.json({ coverageAreas: riderCoverageAreas }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) { return riderErrorResponse(error); }
}
