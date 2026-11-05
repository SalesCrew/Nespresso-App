export const VISIT_TRACKING_FIELDS = 'id,assignment_id,user_id,actual_start_time,actual_end_time,status,notes,early_start_reason,minutes_early_start,early_end_reason,minutes_early_end,foto_maschine_url,foto_kapsellade_url,foto_pos_gesamt_url,foto_extra_url';

export function isUnfinishedVisit(tracking: any): boolean {
  return Boolean(tracking?.actual_start_time && !tracking.actual_end_time);
}

export function nextRequiredPhotoStep(photos: Record<string, string | null>): 1 | 2 | 3 | 4 {
  const missing = ['foto_maschine', 'foto_kapsellade', 'foto_pos_gesamt'].findIndex(key => !photos[key]);
  return (missing < 0 ? 4 : missing + 1) as 1 | 2 | 3 | 4;
}

// Existing tracking uses Vienna wall-clock times with a Z suffix. Preserve that
// convention; changing historical timestamp semantics needs a separate migration.
export function visitWallClockNow(now = new Date()): string {
  return now.toLocaleString('sv-SE', { timeZone: 'Europe/Vienna', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false }).replace(' ', 'T') + '.000Z';
}

export function selectVisit(assignments: any[], tracking: any[], now = new Date(), requestedId?: string | null, scheduledOnly = false) {
  const records = new Map(tracking.map(row => [row.assignment_id, row]));
  const visits = assignments.filter(row => String(row.type || '').toLowerCase() !== 'schulung');
  const unfinished = visits.filter(row => isUnfinishedVisit(records.get(row.id)))
    .sort((a, b) => b.start_ts.localeCompare(a.start_ts) || a.id.localeCompare(b.id));
  const eligible = visits.filter(row => ['assigned', 'buddy_tag'].includes(row.status) && !records.get(row.id)?.actual_end_time);
  const nowMs = now.getTime();
  const current = eligible.filter(row => Date.parse(row.start_ts) <= nowMs && Date.parse(row.end_ts) >= nowMs)
    .sort((a, b) => a.start_ts.localeCompare(b.start_ts));
  const upcoming = eligible.filter(row => Date.parse(row.start_ts) > nowMs).sort((a, b) => a.start_ts.localeCompare(b.start_ts));
  const scheduled = current[0] || upcoming[0] || null;
  const requested = requestedId ? unfinished.find(row => row.id === requestedId)
    || eligible.find(row => row.id === requestedId && Date.parse(row.end_ts) >= nowMs) : null;
  const assignment = requested || (scheduledOnly ? scheduled : unfinished[0] || scheduled);
  return { assignment: assignment || null, tracking: assignment ? records.get(assignment.id) || null : null, unfinished, scheduled };
}

export function historicalCheckoutError(schedule: any, existing: any, end: unknown, confirmed: boolean, now = new Date()): string | null {
  if (!existing?.actual_start_time) return 'VISIT_NOT_STARTED';
  const today = visitWallClockNow(now).slice(0, 10);
  if (String(schedule.start_ts || '').slice(0, 10) < today && (!confirmed || typeof end !== 'string')) return 'HISTORICAL_CHECKOUT_TIME_REQUIRED';
  if (typeof end !== 'string' || !Number.isFinite(Date.parse(end))) return 'INVALID_CHECKOUT_TIME';
  if (Date.parse(end) < Date.parse(existing.actual_start_time) || Date.parse(end) > Date.parse(visitWallClockNow(now)) + 60_000) return 'INVALID_CHECKOUT_TIME';
  return null;
}
