import type { RoadRoute } from './road-routing';

export type RouteLeg = 'pickup' | 'dropoff';
export type RouteChangeStatus = 'PENDING' | 'APPROVED' | 'DECLINED' | 'EXPIRED';
export type RouteChange = {
  id: string;
  leg: RouteLeg;
  status: RouteChangeStatus;
  previousFareCents: number;
  fareCents: number;
  remainingMeters: number;
  expiresAt: string;
  currentRoute?: RoadRoute;
  route: RoadRoute;
};
export type RouteChangeState = { latest: RouteChange | null; approved: RouteChange | null };
export type RouteChangeQuote = {
  token: string;
  previousFareCents: number;
  fareCents: number;
  currentRemainingMeters: number | null;
};
export const routeChangeLeg = (status: string): RouteLeg | null =>
  status === 'ACCEPTED' ? 'pickup' : status === 'PICKED_UP' || status === 'IN_TRANSIT' ? 'dropoff' : null;

export function formatRouteFare(cents: number) {
  return '₱' + (cents / 100).toFixed(2);
}
