import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { getRiderSession, requireRider, RiderError, riderErrorResponse } from '@/lib/rider-access';
import { riderInbox } from '@/lib/rider-inbox';
import { schedulePushDelivery } from '@/lib/push-delivery';

const inboxScope = (userId: string) => ({ customerId: userId, sourceId: { startsWith: 'rider:' }, dismissedAt: null });
const noStore = { headers: { 'Cache-Control': 'private, no-store' } };

function checkOrigin(request: NextRequest) {
  if (request.headers.get('sec-fetch-site') === 'cross-site' || (request.headers.get('origin') && request.headers.get('origin') !== request.nextUrl.origin)) throw new RiderError('This request is not allowed.', 403);
}

export async function GET() {
  try {
    const session = await requireRider(await getRiderSession());
    const items = await riderInbox(db, session.uid); schedulePushDelivery();
    return NextResponse.json({ items }, { headers: { 'Cache-Control': 'private, no-store' } });
  } catch (error) { return riderErrorResponse(error); }
}
export async function PATCH(request: NextRequest) {
  try {
    const session = await requireRider(await getRiderSession());
    checkOrigin(request);
    const body = await request.json().catch(() => null);
    if (!Array.isArray(body?.ids) || body.ids.length > 100 || body.ids.some((id: unknown) => typeof id !== 'string' || id.length > 100)) throw new RiderError('Choose valid notifications.', 400);
    await db.customerNotification.updateMany({ where: { ...inboxScope(session.uid), id: { in: body.ids }, readAt: null }, data: { readAt: new Date() } });
    return NextResponse.json({ ok: true }, noStore);
  } catch (error) { return riderErrorResponse(error); }
}

export async function DELETE(request: NextRequest) {
  try {
    const session = await requireRider(await getRiderSession());
    checkOrigin(request);
    const body = await request.json().catch(() => null);
    const id = typeof body?.id === 'string' && body.id.length > 0 && body.id.length <= 100 ? body.id : null;
    const dismissedAt = new Date();
    const target = body?.all === true ? { createdAt: { lte: dismissedAt } } : id ? { id } : null;
    if (!target) throw new RiderError('Choose a notification to delete.', 400);
    await db.customerNotification.updateMany({
      where: { ...inboxScope(session.uid), ...target },
      data: { dismissedAt },
    });
    return NextResponse.json({ dismissedAt: dismissedAt.toISOString() }, noStore);
  } catch (error) { return riderErrorResponse(error); }
}
