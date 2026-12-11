// Distances for Perfect Match. Coordinates are cached in public.geo_points:
// - markets by their business address ("market:<id>")
// - promotors only by postal code ("plz:<plz>"), never by street address.
// Missing points are geocoded via OpenStreetMap Nominatim (max ~1 request/s)
// and fall back to a postal-code estimate when nothing is known.

export type GeoPoint = { lat: number; lng: number };
export type GeoRequest = { key: string; label: string; query: Record<string, string> };

export const NOMINATIM_URL = "https://nominatim.openstreetmap.org/search";
const USER_AGENT = "SalesCrew-Einsatzplanung/1.0 (+https://nespresso-app-three.vercel.app)";

export function plzKey(plz: string) {
  return `plz:${plz}`;
}

export function marketKey(marketId: string) {
  return `market:${marketId}`;
}

export function normalizePlz(value: unknown): string | null {
  const plz = String(value ?? "").trim();
  return /^\d{4}$/.test(plz) ? plz : null;
}

export function haversineKm(a: GeoPoint, b: GeoPoint): number {
  const rad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(h));
}

// Rough distance when coordinates are missing. Austrian postal codes are
// hierarchical: the more leading digits match, the closer two places are.
export function estimatePlzDistanceKm(a: string | null, b: string | null): number | null {
  if (!a || !b) return null;
  if (a === b) return 3;
  if (a.slice(0, 3) === b.slice(0, 3)) return 10;
  if (a.slice(0, 2) === b.slice(0, 2)) return 25;
  if (a[0] === b[0]) return 60;
  return 150;
}

export async function loadGeoPoints(service: any, keys: string[]): Promise<Map<string, GeoPoint & { label: string | null }>> {
  const unique = [...new Set(keys.filter(Boolean))];
  const result = new Map<string, GeoPoint & { label: string | null }>();
  if (unique.length === 0) return result;
  const { data, error } = await service.from("geo_points").select("key, lat, lng, label").in("key", unique);
  if (error) return result;
  for (const row of data || []) {
    const lat = Number(row.lat);
    const lng = Number(row.lng);
    if (Number.isFinite(lat) && Number.isFinite(lng)) result.set(String(row.key), { lat, lng, label: row.label ?? null });
  }
  return result;
}

export async function geocodeNominatim(query: Record<string, string>, fetchImpl: typeof fetch = fetch, timeoutMs = 4000): Promise<GeoPoint | null> {
  const params = new URLSearchParams({ ...query, countrycodes: "at", format: "jsonv2", limit: "1" });
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetchImpl(`${process.env.GEOCODER_URL || NOMINATIM_URL}?${params.toString()}`, {
      headers: { "User-Agent": USER_AGENT, "Accept-Language": "de" },
      signal: controller.signal,
    });
    if (!response.ok) return null;
    const rows = await response.json();
    const first = Array.isArray(rows) ? rows[0] : null;
    const lat = Number(first?.lat);
    const lng = Number(first?.lon);
    return Number.isFinite(lat) && Number.isFinite(lng) ? { lat, lng } : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

// Geocodes up to `budget` missing points (in order) and stores them.
export async function ensureGeoPoints(
  service: any,
  requests: GeoRequest[],
  known: Map<string, GeoPoint & { label: string | null }>,
  options: { budget?: number; fetchImpl?: typeof fetch; delayMs?: number } = {}
) {
  const budget = options.budget ?? 3;
  const delayMs = options.delayMs ?? 1100;
  const missing = requests.filter((request) => {
    const point = known.get(request.key);
    return !point || (point.label !== null && point.label !== request.label);
  });
  const rows: { key: string; lat: number; lng: number; label: string; source: string; updated_at: string }[] = [];
  for (const [index, request] of missing.slice(0, budget).entries()) {
    if (index > 0 && delayMs > 0) await new Promise((resolve) => setTimeout(resolve, delayMs));
    const point = await geocodeNominatim(request.query, options.fetchImpl);
    if (!point) continue;
    known.set(request.key, { ...point, label: request.label });
    rows.push({ key: request.key, lat: point.lat, lng: point.lng, label: request.label, source: "nominatim", updated_at: new Date().toISOString() });
  }
  if (rows.length > 0) {
    await service.from("geo_points").upsert(rows, { onConflict: "key" });
  }
  return { geocoded: rows.length, stillMissing: Math.max(0, missing.length - rows.length) };
}
