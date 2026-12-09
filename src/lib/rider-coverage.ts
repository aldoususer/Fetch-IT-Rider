import data from "./rider-coverage-data.json";
import { ringContains } from "./service-area";

export const DEFAULT_RIDER_COVERAGE = ["lingayen"];
export const riderCoverageOptions = data.areas.map(({ id, name }) => ({ id, name }));

// Test the actual endpoint coordinates against municipal boundaries.
type Route = { pickupLat: number; pickupLng: number; dropoffLat: number; dropoffLng: number };
const areas = data.areas.map(({ id, polygons }) => ({
  id,
  polygons: polygons.map(rings => {
    const lng = rings[0].map(([x]) => x);
    const lat = rings[0].map(([, y]) => y);
    return { rings, west: Math.min(...lng), east: Math.max(...lng), south: Math.min(...lat), north: Math.max(...lat) };
  }),
}));

export function bookingCoverageAreas(booking: Route) {
  const endpoints = [
    { lat: booking.pickupLat, lng: booking.pickupLng },
    { lat: booking.dropoffLat, lng: booking.dropoffLng },
  ];
  return areas.filter(area => endpoints.some(point => area.polygons.some(({ rings, west, east, south, north }) =>
    point.lng >= west && point.lng <= east && point.lat >= south && point.lat <= north &&
    ringContains(point, rings[0]) && !rings.slice(1).some(ring => ringContains(point, ring)),
  ))).map(area => area.id);
}

export function riderCoverageMatches(selected: readonly string[], booking: Route) {
  return bookingCoverageAreas(booking).some(id => selected.includes(id));
}

export function parseRiderCoverage(value: unknown): string[] | null {
  if (!Array.isArray(value) || !value.length || value.length > riderCoverageOptions.length) return null;
  if (!value.every(id => typeof id === "string" && riderCoverageOptions.some(area => area.id === id))) return null;
  return [...new Set(value)];
}
