// "Rückmeldungen" below "Einsätze verteilen": promotor answers to Anfragen,
// grouped so an admin can confirm whole blocks quickly.

export type InboxInvitationRow = {
  id: string;
  assignment_id: string;
  user_id: string;
  role: string | null;
  status: string;
  responded_at: string | null;
  is_buddy_tag: boolean | null;
  decline_reason: string | null;
  metadata: Record<string, unknown> | null;
};

export type InboxAssignmentRow = {
  id: string;
  start_ts: string;
  end_ts: string;
  location_text: string | null;
  matched_market_id: string | null;
  status: string | null;
  buddy_user_id: string | null;
};

export type InboxParticipantRow = { assignment_id: string; user_id: string; role: string | null };

export type InboxItem = {
  invitationId: string;
  assignmentId: string;
  userId: string;
  start: string;
  end: string;
  market: string;
  kind: "lead" | "buddy";
  competitors: number;
  staffed: boolean;
  blockReason: "staffed" | "contested" | null;
  respondedAt: string | null;
};

export type InboxGroup = {
  userId: string;
  name: string;
  latestResponse: string | null;
  items: InboxItem[];
  confirmable: number;
};

export type DeclinedItem = {
  invitationId: string;
  assignmentId: string;
  userId: string;
  name: string;
  start: string;
  end: string;
  market: string;
  reason: string | null;
  respondedAt: string | null;
  staffed: boolean;
};

export function invitationKind(row: Pick<InboxInvitationRow, "role" | "is_buddy_tag">): "lead" | "buddy" {
  return row.is_buddy_tag || row.role === "buddy" ? "buddy" : "lead";
}

export function isStaffed(
  kind: "lead" | "buddy",
  assignment: Pick<InboxAssignmentRow, "id" | "buddy_user_id">,
  participants: InboxParticipantRow[],
  exceptUserId?: string
) {
  return participants.some((row) =>
    row.assignment_id === assignment.id
    && row.user_id !== exceptUserId
    && (kind === "lead" ? (row.role || "lead") === "lead" : row.role === "buddy")
  ) || (kind === "buddy" && !!assignment.buddy_user_id && assignment.buddy_user_id !== exceptUserId);
}

const byTimeDesc = (left: string | null, right: string | null) => String(right || "").localeCompare(String(left || ""));

export function buildInbox(input: {
  invitations: InboxInvitationRow[];
  assignments: InboxAssignmentRow[];
  participants: InboxParticipantRow[];
  names: Map<string, string>;
  marketNames: Map<string, string>;
  todayKey: string;
}) {
  const assignmentById = new Map(input.assignments.map((row) => [row.id, row]));
  const upcoming = (assignmentId: string) => {
    const assignment = assignmentById.get(assignmentId);
    return assignment && assignment.status !== "cancelled" && assignment.start_ts.slice(0, 10) >= input.todayKey ? assignment : null;
  };
  const marketOf = (assignment: InboxAssignmentRow) =>
    (assignment.matched_market_id && input.marketNames.get(assignment.matched_market_id)) || assignment.location_text || "Einsatz";

  const applied = input.invitations.filter((row) => row.status === "applied" && upcoming(row.assignment_id));
  const competitorCount = new Map<string, number>();
  for (const row of applied) {
    const key = `${row.assignment_id}:${invitationKind(row)}`;
    competitorCount.set(key, (competitorCount.get(key) || 0) + 1);
  }

  const groups = new Map<string, InboxGroup>();
  for (const row of applied) {
    const assignment = upcoming(row.assignment_id)!;
    const kind = invitationKind(row);
    const staffed = isStaffed(kind, assignment, input.participants, row.user_id);
    const competitors = (competitorCount.get(`${row.assignment_id}:${kind}`) || 1) - 1;
    const item: InboxItem = {
      invitationId: row.id,
      assignmentId: row.assignment_id,
      userId: row.user_id,
      start: assignment.start_ts,
      end: assignment.end_ts,
      market: marketOf(assignment),
      kind,
      competitors,
      staffed,
      blockReason: staffed ? "staffed" : competitors > 0 ? "contested" : null,
      respondedAt: row.responded_at,
    };
    const group = groups.get(row.user_id) || {
      userId: row.user_id,
      name: input.names.get(row.user_id) || "Unbekannt",
      latestResponse: null,
      items: [],
      confirmable: 0,
    };
    group.items.push(item);
    if (!group.latestResponse || byTimeDesc(group.latestResponse, row.responded_at) > 0) group.latestResponse = row.responded_at;
    groups.set(row.user_id, group);
  }

  const accepted = [...groups.values()].map((group) => ({
    ...group,
    items: group.items.sort((left, right) => left.start.localeCompare(right.start)),
    // Contested slots stay in the block (first confirmation wins, the others
    // leave the list); only Einsätze that are already staffed are left out.
    confirmable: group.items.filter((item) => item.blockReason !== "staffed").length,
  })).sort((left, right) => byTimeDesc(left.latestResponse, right.latestResponse));

  const declined: DeclinedItem[] = input.invitations
    .filter((row) => row.status === "withdrawn" && !(row.metadata as any)?.admin_dismissed_at && upcoming(row.assignment_id))
    // Buddy-tag invitations withdrawn automatically after someone else got the
    // slot carry no reason; they are not a promotor's Absage.
    .filter((row) => !(row.is_buddy_tag && !row.decline_reason && isStaffed("buddy", upcoming(row.assignment_id)!, input.participants, row.user_id)))
    .map((row) => {
      const assignment = upcoming(row.assignment_id)!;
      return {
        invitationId: row.id,
        assignmentId: row.assignment_id,
        userId: row.user_id,
        name: input.names.get(row.user_id) || "Unbekannt",
        start: assignment.start_ts,
        end: assignment.end_ts,
        market: marketOf(assignment),
        reason: row.decline_reason,
        respondedAt: row.responded_at,
        staffed: isStaffed(invitationKind(row), assignment, input.participants),
      };
    })
    .sort((left, right) => byTimeDesc(left.respondedAt, right.respondedAt));

  return {
    accepted,
    declined,
    counts: { accepted: applied.length, declined: declined.length, confirmable: accepted.reduce((sum, group) => sum + group.confirmable, 0) },
  };
}

// Vienna calendar date (assignments are compared by their stored wall-clock day).
export function viennaTodayKey(now = new Date()) {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Vienna", year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
}

// ---- Client-side view helpers (pure, shared with tests) ----

type LiveItem = Pick<InboxItem, "assignmentId" | "userId" | "kind" | "staffed"> & {
  competitors: number;
  blockReason: InboxItem["blockReason"];
};
type LiveGroup<T extends LiveItem> = { items: T[]; confirmable: number };
type LiveDeclined = Pick<DeclinedItem, "assignmentId" | "userId" | "staffed">;
type ActionRef = { assignmentId: string; userId: string; kind?: "lead" | "buddy" };

// One Einsatz has one lead and one buddy slot.
export const slotKey = (item: { assignmentId: string; kind?: "lead" | "buddy" }) => `${item.assignmentId}:${item.kind || "lead"}`;
const personKey = (item: { assignmentId: string; userId: string }) => `${item.assignmentId}:${item.userId}`;

// Recomputes "N Zusagen" / "Schon besetzt" from what is currently listed, so a
// confirmation or decline elsewhere in the list updates every card at once.
export function withLiveBlockReasons<T extends LiveItem, G extends LiveGroup<T>>(groups: G[]): G[] {
  const perSlot = new Map<string, number>();
  for (const group of groups) for (const item of group.items) perSlot.set(slotKey(item), (perSlot.get(slotKey(item)) || 0) + 1);
  return groups.map((group) => {
    const items = group.items.map((item) => {
      const competitors = (perSlot.get(slotKey(item)) || 1) - 1;
      const blockReason: InboxItem["blockReason"] = item.staffed ? "staffed" : competitors > 0 ? "contested" : null;
      return { ...item, competitors, blockReason };
    });
    return { ...group, items, confirmable: items.filter((item) => item.blockReason !== "staffed").length };
  });
}

// After a confirm: the confirmed Zusagen leave the list, other people's Zusagen
// for the same slot leave too (the server rejected them), slots that turned out
// to be taken are marked staffed, and Absagen for filled slots say so.
export function applyConfirmResults<T extends LiveItem, G extends LiveGroup<T> & { userId: string }, D extends LiveDeclined>(
  data: { accepted: G[]; declined: D[] },
  confirmed: ActionRef[],
  staffed: ActionRef[]
): { accepted: G[]; declined: D[] } {
  const confirmedPeople = new Set(confirmed.map(personKey));
  const filledSlots = new Set(confirmed.map(slotKey));
  const takenSlots = new Set(staffed.map(slotKey));
  const filledAssignments = new Set([...confirmed, ...staffed].map((item) => item.assignmentId));
  const accepted = data.accepted
    .map((group) => ({
      ...group,
      items: group.items
        .filter((item) => !confirmedPeople.has(personKey(item)) && !filledSlots.has(slotKey(item)))
        .map((item) => (takenSlots.has(slotKey(item)) ? { ...item, staffed: true } : item)),
    }))
    .filter((group) => group.items.length > 0);
  const declined = data.declined.map((item) => (filledAssignments.has(item.assignmentId) ? { ...item, staffed: true } : item));
  return { accepted: withLiveBlockReasons<T, G>(accepted), declined };
}

// Removes handled rows (declined Zusagen, dismissed Absagen) and refreshes the badges.
export function removeHandled<T extends LiveItem, G extends LiveGroup<T>, D extends LiveDeclined>(
  data: { accepted: G[]; declined: D[] },
  handled: ActionRef[]
): { accepted: G[]; declined: D[] } {
  const keys = new Set(handled.map(personKey));
  const accepted = data.accepted
    .map((group) => ({ ...group, items: group.items.filter((item) => !keys.has(personKey(item))) }))
    .filter((group) => group.items.length > 0);
  return { accepted: withLiveBlockReasons<T, G>(accepted), declined: data.declined.filter((item) => !keys.has(personKey(item))) };
}
