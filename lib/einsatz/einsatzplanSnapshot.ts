// Invite outcomes for the admin Einsatzplan list ("Eingeladen / Angenommen /
// Abgelehnt" and the hover names), built from the snapshot's invitation rows.

export type SnapshotInvite = { a: string; s: string; n: string | null; r: string | null };

export type InviteCounts = Record<string, { invited: number; accepted: number; rejected: number }>;
export type InviteDetails = Record<string, {
  invited: string[];
  // Invited but not answered yet ("vorab zugeteilt", not confirmed).
  pending: string[];
  accepted: string[];
  rejected: string[];
  rejectedDetails: { name: string; reason: string | null }[];
}>;
export type InviteSummary = { counts: InviteCounts; details: InviteDetails };

export function summarizeInvites(rows: SnapshotInvite[]): InviteSummary {
  const counts: InviteCounts = {};
  const details: InviteDetails = {};
  for (const row of rows || []) {
    const id = String(row?.a || "");
    if (!id) continue;
    const name = row.n || "Unbekannt";
    const count = counts[id] || (counts[id] = { invited: 0, accepted: 0, rejected: 0 });
    const detail = details[id] || (details[id] = { invited: [], pending: [], accepted: [], rejected: [], rejectedDetails: [] });
    // Same rules as the previous counts/details endpoints.
    count.invited += 1;
    detail.invited.push(name);
    if (row.s === "invited") detail.pending.push(name);
    if (row.s === "applied") {
      count.accepted += 1;
      detail.accepted.push(name);
    }
    if (row.s === "rejected" || row.s === "withdrawn") {
      count.rejected += 1;
      detail.rejected.push(name);
      detail.rejectedDetails.push({ name, reason: row.r || null });
    }
  }
  return { counts, details };
}
