import { NextResponse } from "next/server";

import { requireAdmin } from "@/lib/auth/routeGuards";
import { summarizeInvites } from "@/lib/einsatz/einsatzplanSnapshot";
import { withEinsatzPhotoUrls } from "@/lib/storage/einsatzPhotos";
import { createSupabaseServiceClient } from "@/lib/supabase/service";

const TRACKING_PHOTO_FIELDS = [
  "tracking_foto_maschine_url",
  "tracking_foto_kapsellade_url",
  "tracking_foto_pos_gesamt_url",
  "tracking_foto_extra_url",
];

// Admin Einsatzplan list in one database call (see admin_einsatzplan_snapshot).
// ?part=invites returns only the invite counts/names for a cheap refresh.
export async function GET(request: Request) {
  const auth = await requireAdmin();
  if (!auth.ok) return auth.response;

  const invitesOnly = new URL(request.url).searchParams.get("part") === "invites";
  try {
    const service = createSupabaseServiceClient();
    const { data, error } = await service.rpc("admin_einsatzplan_snapshot", { p_include_assignments: !invitesOnly });
    if (error) throw error;

    const snapshot = (data || {}) as { assignments?: any[] | null; invites?: any[] | null };
    const invites = summarizeInvites(snapshot.invites || []);
    const headers = { "Cache-Control": "no-store" };
    if (invitesOnly) return NextResponse.json({ invites }, { headers });

    const assignments = (snapshot.assignments || []).map((row) => withEinsatzPhotoUrls(row, TRACKING_PHOTO_FIELDS));
    return NextResponse.json({ assignments, invites, generatedAt: new Date().toISOString() }, { headers });
  } catch {
    return NextResponse.json({ error: "Einsatzplan konnte nicht geladen werden." }, { status: 500 });
  }
}
