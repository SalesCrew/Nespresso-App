// Loading the admin Einsatzplan in date ranges.
//
// With a whole planning year the list is several thousand Einsätze; in one
// response it would grow past the 4.5 MB limit of a Vercel function as the
// Einsätze get tracking data and photos. The server hands out range
// boundaries (the start time of every EINSATZPLAN_RANGE_ROWS-th Einsatz) and
// the page loads [-inf, b1), [b1, b2), ..., [bn, +inf) in parallel. The ranges
// cover the whole time axis, so an Einsatz created in between still lands in
// exactly one of them.

// ~1500 Einsätze per range: at most ~2.5 MB even if every row had photos.
export const EINSATZPLAN_RANGE_ROWS = 1500;

export type EinsatzplanRange = { from: string | null; to: string | null };

type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

/** Query value -> ISO timestamp; null for an open side; undefined if invalid. */
export function parseRangeBound(value: string | null | undefined): string | null | undefined {
  if (value === null || value === undefined || value === "") return null;
  if (value.length > 40) return undefined;
  const time = Date.parse(value);
  if (!Number.isFinite(time)) return undefined;
  return new Date(time).toISOString();
}

/** Boundaries from the server -> consecutive ranges covering everything. */
export function rangesFromBoundaries(boundaries: unknown): EinsatzplanRange[] {
  const list = (Array.isArray(boundaries) ? boundaries : [])
    .map((value) => (typeof value === "string" ? parseRangeBound(value) : undefined))
    .filter((value): value is string => typeof value === "string");
  // Same ISO format everywhere, so string order is time order.
  const sorted = Array.from(new Set(list)).sort();
  const ranges: EinsatzplanRange[] = [];
  let from: string | null = null;
  for (const to of sorted) {
    ranges.push({ from, to });
    from = to;
  }
  ranges.push({ from, to: null });
  return ranges;
}

export function rangeUrl(range: EinsatzplanRange): string {
  const params = new URLSearchParams({ part: "assignments" });
  if (range.from) params.set("from", range.from);
  if (range.to) params.set("to", range.to);
  return `/api/admin/einsatzplan?${params.toString()}`;
}

/** Concatenates the ranges in order; an Einsatz is kept once. */
export function mergeRangeRows(chunks: any[][]): any[] {
  const seen = new Set<string>();
  const rows: any[] = [];
  for (const chunk of chunks) {
    for (const row of chunk || []) {
      const id = row?.id ? String(row.id) : "";
      if (id) {
        if (seen.has(id)) continue;
        seen.add(id);
      }
      rows.push(row);
    }
  }
  return rows;
}

async function getJson(fetchImpl: FetchLike, url: string) {
  const res = await fetchImpl(url, { cache: "no-store" });
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(`Laden fehlgeschlagen: ${res.status} ${text}`);
  }
  return res.json();
}

export type LoadedEinsatzplan = { assignments: any[]; invites: any; requests: number };

/**
 * All Einsätze (in parallel ranges) plus the invite summary. Falls back to the
 * single full request when the ranges are not available (e.g. a database
 * without admin_einsatzplan_ranges) or a range fails.
 */
export async function loadEinsatzplanSnapshot(
  fetchImpl: FetchLike = (input, init) => fetch(input, init),
): Promise<LoadedEinsatzplan> {
  const [rangesJson, invitesJson] = await Promise.all([
    getJson(fetchImpl, "/api/admin/einsatzplan?part=ranges").catch(() => null),
    getJson(fetchImpl, "/api/admin/einsatzplan?part=invites").catch(() => null),
  ]);
  if (rangesJson && Array.isArray(rangesJson.ranges) && invitesJson) {
    const ranges = rangesFromBoundaries(rangesJson.ranges);
    try {
      const chunks = await Promise.all(
        ranges.map((range) => getJson(fetchImpl, rangeUrl(range)).then((json) => {
          if (!Array.isArray(json?.assignments)) throw new Error("Unvollständige Antwort");
          return json.assignments as any[];
        })),
      );
      return { assignments: mergeRangeRows(chunks), invites: invitesJson.invites ?? null, requests: ranges.length + 2 };
    } catch {
      // fall through to the single request
    }
  }
  const full = await getJson(fetchImpl, "/api/admin/einsatzplan");
  return { assignments: Array.isArray(full?.assignments) ? full.assignments : [], invites: full?.invites ?? null, requests: 1 };
}
