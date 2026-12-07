export const DECLINE_REASON_MAX_LENGTH = 1000

export type InvitedAssignment = {
  id: string
  date?: string
  time?: string
  location?: string | null
}

export type DeclinedMarketGroup = {
  key: string
  location: string
  assignments: InvitedAssignment[]
}

export type InviteResponse =
  | { assignmentId: string; status: 'applied' }
  | { assignmentId: string; status: 'withdrawn'; reason: string }

export function normalizeDeclineReason(value: unknown): string {
  if (typeof value !== 'string') return ''
  return value.trim().slice(0, DECLINE_REASON_MAX_LENGTH)
}

function marketKey(location: string | null | undefined): string {
  const text = (location || '').trim()
  return text ? text.toLocaleLowerCase('de-DE') : '(ohne markt)'
}

// One group per market the promotor did not select; dates at the same market share one reason.
export function groupUnselectedByMarket(
  invited: InvitedAssignment[],
  selectedIds: string[]
): DeclinedMarketGroup[] {
  const selected = new Set(selectedIds)
  const groups = new Map<string, DeclinedMarketGroup>()
  for (const assignment of invited) {
    if (selected.has(assignment.id)) continue
    const key = marketKey(assignment.location)
    const group = groups.get(key)
    if (group) group.assignments.push(assignment)
    else groups.set(key, { key, location: (assignment.location || '').trim() || 'Ohne Markt', assignments: [assignment] })
  }
  return [...groups.values()]
}

export function missingReasonKeys(groups: DeclinedMarketGroup[], reasons: Record<string, string>): string[] {
  return groups.filter(group => !normalizeDeclineReason(reasons[group.key])).map(group => group.key)
}

export function buildInviteResponses(
  invited: InvitedAssignment[],
  selectedIds: string[],
  reasons: Record<string, string>
): InviteResponse[] {
  const groups = groupUnselectedByMarket(invited, selectedIds)
  if (missingReasonKeys(groups, reasons).length > 0) {
    throw new Error('Für jeden nicht angenommenen Markt ist eine Begründung nötig.')
  }
  const selected = new Set(selectedIds)
  const responses: InviteResponse[] = invited
    .filter(assignment => selected.has(assignment.id))
    .map(assignment => ({ assignmentId: assignment.id, status: 'applied' }))
  for (const group of groups) {
    const reason = normalizeDeclineReason(reasons[group.key])
    for (const assignment of group.assignments) {
      responses.push({ assignmentId: assignment.id, status: 'withdrawn', reason })
    }
  }
  return responses
}
