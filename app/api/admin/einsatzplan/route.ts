import { NextResponse } from "next/server";

import { requireAdmin } from "@/lib/auth/routeGuards";
import { EINSATZPLAN_RANGE_ROWS, parseRangeBound } from "@/lib/einsatz/einsatzplanRanges";
import { summarizeInvites } from "@/lib/einsatz/einsatzplanSnapshot";
import { withEinsatzPhotoUrls } from "@/lib/storage/einsatzPhotos";
import { createSupabaseServiceClient } from "@/lib/supabase/service";

const TRACKING_PHOTO_FIELDS = [
  "tracking_foto_maschine_url",
  "tracking_foto_kapsellade_url",
  "tracking_foto_pos_gesamt_url",
  "tracking_foto_extra_url",
];

// Admin Einsatzplan list (see admin_einsatzplan_snapshot).
//   ?part=invites                 invite counts/names only (cheap refresh)
//   ?part=ranges                  range boundaries, ~1500 Einsätze per range
//   ?part=assignments&from=&to=   Einsätze with from <= start < to (either side open)
//   (no part)                     everything in one response (older tabs)
// The page loads the ranges in parallel, so no single response comes near the
// 4.5 MB function response limit when the plan covers a whole year.
export async function GET(request: Request) {
  const auth = await requireAdmin();
  if (!auth.ok) return auth.response;

  const params = new URL(request.url).searchParams;
  const part = params.get("part");
  const headers = { "Cache-Control": "no-store" };
  try {
    const service = createSupabaseServiceClient();

    if (part === "ranges") {
      const { data, error } = await service.rpc("admin_einsatzplan_ranges", { p_rows: EINSATZPLAN_RANGE_ROWS });
      if (error) throw error;
      return NextResponse.json({ ranges: Array.isArray(data) ? data : [] }, { headers });
    }

    if (part === "assignments") {
      const from = parseRangeBound(params.get("from"));
      const to = parseRangeBound(params.get("to"));
      if (from === undefined || to === undefined) {
        return NextResponse.json({ error: "Ungültiger Zeitraum." }, { status: 400, headers });
      }
      const { data, error } = await service.rpc("admin_einsatzplan_snapshot", {
        p_include_assignments: true,
        p_from: from,
        p_to: to,
        p_include_invites: false,
      });
      if (error) throw error;
      const rows = ((data || {}) as { assignments?: any[] | null }).assignments || [];
      const assignments = rows.map((row) => withEinsatzPhotoUrls(row, TRACKING_PHOTO_FIELDS));
      return NextResponse.json({ assignments }, { headers });
    }

    const invitesOnly = part === "invites";
    const { data, error } = await service.rpc("admin_einsatzplan_snapshot", { p_include_assignments: !invitesOnly });
    if (error) throw error;

    const snapshot = (data || {}) as { assignments?: any[] | null; invites?: any[] | null };
    const invites = summarizeInvites(snapshot.invites || []);
    if (invitesOnly) return NextResponse.json({ invites }, { headers });

    const assignments = (snapshot.assignments || []).map((row) => withEinsatzPhotoUrls(row, TRACKING_PHOTO_FIELDS));
    return NextResponse.json({ assignments, invites, generatedAt: new Date().toISOString() }, { headers });
  } catch {
    return NextResponse.json({ error: "Einsatzplan konnte nicht geladen werden." }, { status: 500 });
  }
}
