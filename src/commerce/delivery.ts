export interface Point {
  lat: number;
  lng: number;
}

/** Assumed average speed of a delivery rider in city traffic. */
const RIDER_KMH = 25;
const EARTH_DIAMETER_KM = 12_742;

export function distanceKm(a: Point, b: Point): number {
  const rad = Math.PI / 180;
  const h =
    Math.sin(((b.lat - a.lat) * rad) / 2) ** 2 +
    Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(((b.lng - a.lng) * rad) / 2) ** 2;
  return EARTH_DIAMETER_KM * Math.asin(Math.sqrt(h));
}

/** ETA = preparation + travel, rounded up so we never promise too early. */
export function etaMinutes(prepMinutes: number, from: Point, to: Point): number {
  return Math.ceil(prepMinutes + (distanceKm(from, to) / RIDER_KMH) * 60);
}
