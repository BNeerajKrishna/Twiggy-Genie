/**
 * Plain English: maps and delivery time.
 * - The 6 cities Twiggy serves, with a centre point for each.
 * - Distance between two points on Earth ("as the crow flies").
 * - Delivery ETA = kitchen prep time + rider travel time.
 *   Travel time assumes roads are 1.3x longer than a straight line and the
 *   rider averages 20 km/h in city traffic.
 */

export const CITIES = ["Bengaluru", "Mumbai", "Delhi", "Hyderabad", "Chennai", "Pune"] as const;
export type City = (typeof CITIES)[number];

/** Approximate city centres. Used as the delivery point when a user has no exact location. */
export const CITY_CENTRES: Record<City, { lat: number; lng: number; label: string }> = {
  Bengaluru: { lat: 12.9716, lng: 77.5946, label: "MG Road, Bengaluru" },
  Mumbai: { lat: 19.076, lng: 72.8777, label: "Bandra Kurla Complex, Mumbai" },
  Delhi: { lat: 28.6139, lng: 77.209, label: "Connaught Place, New Delhi" },
  Hyderabad: { lat: 17.385, lng: 78.4867, label: "Abids, Hyderabad" },
  Chennai: { lat: 13.0827, lng: 80.2707, label: "T. Nagar, Chennai" },
  Pune: { lat: 18.5204, lng: 73.8567, label: "Shivajinagar, Pune" },
};

const CITY_ALIASES: Record<string, City> = {
  bengaluru: "Bengaluru",
  bangalore: "Bengaluru",
  blr: "Bengaluru",
  mumbai: "Mumbai",
  bombay: "Mumbai",
  delhi: "Delhi",
  "new delhi": "Delhi",
  ncr: "Delhi",
  hyderabad: "Hyderabad",
  hyd: "Hyderabad",
  chennai: "Chennai",
  madras: "Chennai",
  pune: "Pune",
  poona: "Pune",
};

/** "bangalore" -> "Bengaluru". Returns null for cities we don't serve. */
export function normalizeCity(input: unknown): City | null {
  if (typeof input !== "string") return null;
  return CITY_ALIASES[input.trim().toLowerCase().replace(/\s+/g, " ")] ?? null;
}

export const ROAD_FACTOR = 1.3;
export const RIDER_SPEED_KMPH = 20;

/** Straight-line distance in km between two points (haversine formula). */
export function haversineKm(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const R = 6371; // Earth's radius in km
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** Rider travel minutes for a straight-line distance (rounded up, at least 1). */
export function travelMinutes(km: number): number {
  return Math.max(1, Math.ceil(((km * ROAD_FACTOR) / RIDER_SPEED_KMPH) * 60));
}

/** Delivery ETA in minutes = prep time + travel time. */
export function etaMinutes(prepMinutes: number, km: number): number {
  return prepMinutes + travelMinutes(km);
}

export function roundKm(km: number): number {
  return Math.round(km * 10) / 10;
}
