// The database refuses a second lead promotor per Einsatz
// (trigger trg_single_lead_participant, migration 20261211150000).
export const LEAD_CONFLICT_MESSAGE = "assignment_already_has_lead";

export function isLeadConflict(error: { code?: string | null; message?: string | null } | null | undefined): boolean {
  return !!error && String(error.message || "").includes(LEAD_CONFLICT_MESSAGE);
}
