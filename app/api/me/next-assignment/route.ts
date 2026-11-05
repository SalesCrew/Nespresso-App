import { NextResponse } from 'next/server';
import { requireUser } from '@/lib/auth/routeGuards';
import { createSupabaseServiceClient } from '@/lib/supabase/service';
import { selectVisit, VISIT_TRACKING_FIELDS } from '@/lib/einsatz/visitWorkflow';
import { withEinsatzPhotoUrls } from '@/lib/storage/einsatzPhotos';

export async function GET(request: Request) {
  const auth = await requireUser();
  if (!auth.ok) return auth.response;
  const service = createSupabaseServiceClient();
  try {
    const ids = new Set<string>();
    for (let offset = 0; ; offset += 1000) {
      const { data, error } = await service.from('assignment_participants').select('assignment_id')
        .eq('user_id', auth.user.id).order('assignment_id').range(offset, offset + 999);
      if (error) throw error;
      for (const row of data || []) ids.add(row.assignment_id);
      if (!data || data.length < 1000) break;
    }
    const params = new URL(request.url).searchParams;
    const requestedId = params.get('assignment_id');
    if (requestedId && !ids.has(requestedId)) return NextResponse.json({ error: 'Einsatz nicht gefunden.' }, { status: 404 });
    const assignments: any[] = [];
    const idList = [...ids];
    for (let offset = 0; offset < idList.length; offset += 100) {
      const { data, error } = await service.from('assignments')
        .select('id,title,location_text,postal_code,city,region,start_ts,end_ts,status,type,special_status,matched_market_id')
        .in('id', idList.slice(offset, offset + 100));
      if (error) throw error;
      assignments.push(...(data || []));
    }
    const tracking: any[] = [];
    if (ids.size) for (let offset = 0; ; offset += 1000) {
      const { data, error } = await service.from('assignment_tracking').select(VISIT_TRACKING_FIELDS)
        .eq('user_id', auth.user.id).order('id').range(offset, offset + 999);
      if (error) throw error;
      tracking.push(...(data || []));
      if (!data || data.length < 1000) break;
    }
    const selected = selectVisit(assignments, tracking, new Date(), requestedId, params.get('view') === 'scheduled');
    const withAddress = (row: any) => row ? { ...row, address: row.postal_code && row.city ? `${row.postal_code} ${row.city}` : row.location_text } : null;
    return NextResponse.json({
      assignment: withAddress(selected.assignment),
      tracking: selected.tracking ? withEinsatzPhotoUrls(selected.tracking) : null,
      unfinished_assignments: selected.unfinished.map(withAddress),
      scheduled_assignment: withAddress(selected.scheduled),
    }, { headers: { 'Cache-Control': 'private, no-store' } });
  } catch {
    return NextResponse.json({ error: 'Die Einsätze konnten gerade nicht geladen werden. Bitte erneut versuchen.' }, { status: 503 });
  }
}
