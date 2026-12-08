import type { NextRequest } from 'next/server';
import { limitRequests, RateLimitError } from '@/lib/request-guard';
import { requireRider, riderErrorResponse } from '@/lib/rider-access';
import { getSession } from '@/lib/session';

const DAY_LIMIT = 6_000;

function rejectTile(status: number, retryAfter?: number) {
  const headers = new Headers({ 'Cache-Control': 'private, no-store' });
  if (retryAfter) headers.set('Retry-After', String(retryAfter));
  return new Response(null, { status, headers });
}

export async function GET(req: NextRequest) {
  try {
    const site = req.headers.get('sec-fetch-site');
    if (site && site !== 'same-origin') return rejectTile(403);
    const rider = await requireRider(await getSession());
    const key = process.env.TOMTOM_API_KEY?.trim();
    if (!key) return rejectTile(503);

    const coords = ['z', 'x', 'y'].map(part => req.nextUrl.searchParams.get(part) ?? '');
    if (coords.some(value => !/^\d{1,7}$/.test(value))) return rejectTile(400);
    const [z, x, y] = coords.map(Number);
    if (z < 3 || z > 19 || x >= 2 ** z || y >= 2 ** z) return rejectTile(400);

    const configured = Number(process.env.TOMTOM_TRAFFIC_DAILY_LIMIT);
    const dayLimit = Number.isInteger(configured) && configured > 0 ? Math.min(DAY_LIMIT, configured) : DAY_LIMIT;
    await limitRequests('rider:tomtom-tile-minute', rider.uid, 120, 60_000);
    await limitRequests('rider:tomtom-tile-day', 'all-riders', dayLimit, 86_400_000);

    const upstream = await fetch(`https://api.tomtom.com/maps/orbis/traffic/flow/raster/tile/${z}/${x}/${y}?style=light`, {
      headers: { Accept: 'image/png', 'TomTom-Api-Key': key, 'TomTom-Api-Version': '2' },
      signal: AbortSignal.any([req.signal, AbortSignal.timeout(5_000)]),
      redirect: 'error',
      cache: 'no-store',
    });
    if (!upstream.ok || !upstream.body || upstream.headers.get('content-type')?.split(';')[0] !== 'image/png') {
      await upstream.body?.cancel();
      return rejectTile(upstream.status === 429 ? 429 : 502);
    }
    const maxAge = upstream.headers.get('cache-control')?.match(/\bmax-age=(\d+)\b/i);
    return new Response(upstream.body, { headers: {
      'Content-Type': 'image/png',
      'Cache-Control': maxAge ? `private, max-age=${Math.min(60, Number(maxAge[1]))}` : 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
    } });
  } catch (error) {
    return error instanceof RateLimitError ? rejectTile(429, error.retryAfter) : riderErrorResponse(error);
  }
}
