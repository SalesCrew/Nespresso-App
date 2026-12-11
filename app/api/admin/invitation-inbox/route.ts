import { NextResponse } from "next/server";

import { requireAdmin } from "@/lib/auth/routeGuards";
import { buildInbox, invitationKind, isStaffed, viennaTodayKey } from "@/lib/einsatz/invitationInbox";
import { isLeadConflict } from "@/lib/einsatz/leadGuard";
import { createSupabaseServiceClient } from "@/lib/supabase/service";

const MAX_ITEMS = 100;

async function selectIn(service: any, table: string, columns: string, column: string, values: string[]) {
  const unique = [...new Set(values.filter(Boolean))];
  const rows: any[] = [];
  for (let index = 0; index < unique.length; index += 150) {
    const { data, error } = await service.from(table).select(columns).in(column, unique.slice(index, index + 150));
    if (error) throw error;
    rows.push(...(data || []));
  }
  return rows;
}

export async function GET() {
  const auth = await requireAdmin();
  if (!auth.ok) return auth.response;

  try {
    const service = createSupabaseServiceClient();
    const { data: invitations, error } = await service
      .from("assignment_invitations")
      .select("id, assignment_id, user_id, role, status, responded_at, is_buddy_tag, decline_reason, metadata")
      .in("status", ["applied", "withdrawn"]);
    if (error) throw error;

    const rows = invitations || [];
    const assignmentIds = rows.map((row: any) => String(row.assignment_id));
    const assignments = await selectIn(service, "assignments", "id, start_ts, end_ts, location_text, matched_market_id, status, buddy_user_id", "id", assignmentIds);
    const participants = await selectIn(service, "assignment_participants", "assignment_id, user_id, role", "assignment_id", assignmentIds);
    const users = await selectIn(service, "user_profiles", "user_id, display_name", "user_id", rows.map((row: any) => String(row.user_id)));
    const markets = await selectIn(service, "markets", "id, name", "id", assignments.map((row: any) => String(row.matched_market_id || "")));

    const inbox = buildInbox({
      invitations: rows,
      assignments,
      participants,
      names: new Map(users.map((user: any) => [String(user.user_id), String(user.display_name || "Unbekannt")])),
      marketNames: new Map(markets.map((market: any) => [String(market.id), String(market.name || "")])),
      todayKey: viennaTodayKey(),
    });
    return NextResponse.json(inbox, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return NextResponse.json({ error: "Rückmeldungen konnten nicht geladen werden." }, { status: 500 });
  }
}

type ActionItem = { assignmentId: string; userId: string; invitationId?: string };

async function confirmOne(service: any, item: ActionItem) {
  const { data: invitation } = await service
    .from("assignment_invitations")
    .select("id, assignment_id, user_id, role, status, is_buddy_tag")
    .eq("assignment_id", item.assignmentId)
    .eq("user_id", item.userId)
    .eq("status", "applied")
    .maybeSingle();
  if (!invitation) return "not_pending";

  const { data: assignment } = await service
    .from("assignments")
    .select("id, status, buddy_user_id")
    .eq("id", item.assignmentId)
    .maybeSingle();
  if (!assignment || assignment.status === "cancelled") return "not_found";

  const kind = invitationKind(invitation);
  const { data: participants } = await service
    .from("assignment_participants")
    .select("assignment_id, user_id, role")
    .eq("assignment_id", item.assignmentId);
  if (isStaffed(kind, assignment, participants || [], item.userId)) return "staffed";

  const now = new Date().toISOString();
  if (invitation.is_buddy_tag) {
    // The DB trigger trg_buddy_tag_acceptance sets the buddy participant,
    // buddy fields and withdraws competing buddy invitations.
    const { error } = await service
      .from("assignment_invitations")
      .update({ status: "accepted", responded_at: now })
      .eq("id", invitation.id)
      .eq("status", "applied");
    return error ? "failed" : "ok";
  }

  const { error: participantError } = await service
    .from("assignment_participants")
    .upsert({ assignment_id: item.assignmentId, user_id: item.userId, role: kind, chosen_by_admin: true, chosen_at: now });
  // Someone else became lead between the check above and this write.
  if (participantError) return isLeadConflict(participantError) ? "staffed" : "failed";

  if (kind === "buddy") {
    const { data: profile } = await service.from("user_profiles").select("display_name").eq("user_id", item.userId).maybeSingle();
    const { error } = await service
      .from("assignments")
      .update({ status: "buddy_tag", buddy_user_id: item.userId, buddy_name: profile?.display_name || null })
      .eq("id", item.assignmentId);
    if (error) return "failed";
  } else {
    const { error } = await service.from("assignments").update({ status: "assigned" }).eq("id", item.assignmentId);
    if (error) return "failed";
  }

  await service
    .from("assignment_invitations")
    .update({ status: "accepted", responded_at: now })
    .eq("id", invitation.id)
    .eq("status", "applied");
  // Same as the Einsatzplan detail flow: other applicants for this slot are rejected.
  await service
    .from("assignment_invitations")
    .update({ status: "rejected", responded_at: now })
    .eq("assignment_id", item.assignmentId)
    .eq("role", invitation.role)
    .eq("status", "applied")
    .neq("user_id", item.userId);
  return "ok";
}

async function declineOne(service: any, item: ActionItem) {
  const { data, error } = await service
    .from("assignment_invitations")
    .update({ status: "rejected" })
    .eq("assignment_id", item.assignmentId)
    .eq("user_id", item.userId)
    .eq("status", "applied")
    .select("id");
  if (error) return "failed";
  return data && data.length > 0 ? "ok" : "not_pending";
}

async function dismissOne(service: any, item: ActionItem, adminId: string) {
  const { data: invitation } = await service
    .from("assignment_invitations")
    .select("id, metadata")
    .eq("assignment_id", item.assignmentId)
    .eq("user_id", item.userId)
    .eq("status", "withdrawn")
    .maybeSingle();
  if (!invitation) return "not_pending";
  const metadata = { ...(invitation.metadata || {}), admin_dismissed_at: new Date().toISOString(), admin_dismissed_by: adminId };
  const { error } = await service.from("assignment_invitations").update({ metadata }).eq("id", invitation.id);
  return error ? "failed" : "ok";
}

export async function POST(request: Request) {
  const auth = await requireAdmin();
  if (!auth.ok) return auth.response;

  const body = await request.json().catch(() => null);
  const action = String(body?.action || "");
  const items: ActionItem[] = (Array.isArray(body?.items) ? body.items : [])
    .map((item: any) => ({ assignmentId: String(item?.assignmentId || ""), userId: String(item?.userId || "") }))
    .filter((item: ActionItem) => item.assignmentId && item.userId);
  if (!["confirm", "decline", "dismiss"].includes(action) || items.length === 0) {
    return NextResponse.json({ error: "action and items required" }, { status: 400 });
  }
  if (items.length > MAX_ITEMS) return NextResponse.json({ error: "too many items" }, { status: 400 });

  try {
    const service = createSupabaseServiceClient();
    const results: { assignmentId: string; userId: string; result: string }[] = [];
    // Sequential on purpose: a block can contain the same Einsatz only once per
    // person, and the staffed check must see the previous confirmation.
    for (const item of items) {
      const result = action === "confirm"
        ? await confirmOne(service, item)
        : action === "decline"
          ? await declineOne(service, item)
          : await dismissOne(service, item, auth.user.id);
      results.push({ ...item, result });
    }
    return NextResponse.json({ ok: results.every((row) => row.result === "ok"), results });
  } catch {
    return NextResponse.json({ error: "Aktion fehlgeschlagen" }, { status: 500 });
  }
}
