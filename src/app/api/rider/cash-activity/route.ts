import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { getRiderSession } from "@/lib/rider-access";
import { readRiderCashActivity } from "@/lib/rider-cash-fees";

export async function GET(request: Request) {
  const session = await getRiderSession();
  if (!session || session.role !== "RIDER") {
    return NextResponse.json({ error: "Rider sign-in required." }, { status: 401 });
  }
  const page = Number(new URL(request.url).searchParams.get("page") ?? 1);
  if (!Number.isInteger(page) || page < 1 || page > 10000) return NextResponse.json({ error: "Invalid remittance history page." }, { status: 400 });
  return NextResponse.json(await readRiderCashActivity(db, session.uid, page), { headers: { "Cache-Control": "private, no-store" } });
}
