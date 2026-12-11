import { NextResponse } from "next/server";

import { requestFastJson } from "@/lib/ai/fastJson";
import { requireAdmin } from "@/lib/auth/routeGuards";
import { createSupabaseServiceClient } from "@/lib/supabase/service";
import { buildTodoFacts, deterministicTodoText, TODO_SYSTEM_PROMPT, validateTodoText, type TodoFacts } from "@/lib/ai/whatsTodo";

// Per-instance cache so the dashboard doesn't wait for the model on every visit.
let cached: { key: string; at: number; response: string; source: string } | null = null;
const CACHE_MS = 10 * 60_000;

export async function GET() {
  const auth = await requireAdmin();
  if (!auth.ok) return auth.response;

  try {
    const service = createSupabaseServiceClient();
    const now = new Date();
    const endOfMonth = new Date(now.getFullYear(), now.getMonth() + 1, 0, 23, 59, 59, 999);
    const endOfWeek = new Date(now);
    endOfWeek.setDate(now.getDate() + (now.getDay() === 0 ? 0 : 7 - now.getDay()));
    endOfWeek.setHours(23, 59, 59, 999);

    const [assignmentsMonthResult, assignmentsWeekResult, appliedInvitationsResult,
      pendingRequestsResult, promotorsResult, activeContractsResult, applicationsResult, declinedResult] = await Promise.all([
      service.from("assignments").select("id").gte("start_ts", now.toISOString()).lte("start_ts", endOfMonth.toISOString()),
      service.from("assignments").select("id").gte("start_ts", now.toISOString()).lte("start_ts", endOfWeek.toISOString()),
      service.from("assignment_invitations").select("id, assignment:assignments!inner(start_ts)")
        .eq("status", "applied")
        .gte("assignment.start_ts", now.toISOString())
        .lte("assignment.start_ts", endOfMonth.toISOString()),
      service.from("special_status_requests").select("request_type").eq("status", "pending"),
      service.from("promotor_profiles").select("user_id"),
      service.from("dienstvertrag_files").select("user_id").eq("is_active", true),
      service.from("applications").select("id", { count: "exact" }).eq("status", "received"),
      service.from("assignment_invitations").select("id, metadata, assignment:assignments!inner(start_ts)")
        .eq("status", "withdrawn")
        .gte("assignment.start_ts", now.toISOString()),
    ]);

    // Participants only for the Einsätze we count (an unfiltered select is capped at 1000 rows).
    const countedIds = [...new Set([...(assignmentsMonthResult.data || []), ...(assignmentsWeekResult.data || [])].map((item: any) => String(item.id)))];
    const assignedIds = new Set<string>();
    for (let index = 0; index < countedIds.length; index += 150) {
      const { data } = await service.from("assignment_participants").select("assignment_id").in("assignment_id", countedIds.slice(index, index + 150));
      for (const row of data || []) assignedIds.add(String((row as any).assignment_id));
    }
    const pending = pendingRequestsResult.data || [];
    const contractedIds = new Set((activeContractsResult.data || []).map((item: any) => String(item.user_id)));
    const missingContractIds = (promotorsResult.data || [])
      .map((item: any) => String(item.user_id))
      .filter((id) => !contractedIds.has(id));
    const { data: missingContractProfiles } = missingContractIds.length
      ? await service.from("user_profiles").select("display_name").in("user_id", missingContractIds)
      : { data: [] as any[] };
    const missingContractNames = (missingContractProfiles || []).map((item: any) => String(item.display_name || "Unbekannt"));

    const facts: TodoFacts = buildTodoFacts({
      openMonth: (assignmentsMonthResult.data || []).filter((item: any) => !assignedIds.has(String(item.id))).length,
      openWeek: (assignmentsWeekResult.data || []).filter((item: any) => !assignedIds.has(String(item.id))).length,
      waitingAccepted: appliedInvitationsResult.data?.length || 0,
      newDeclines: (declinedResult.data || []).filter((item: any) => !item?.metadata?.admin_dismissed_at).length,
      sickRequests: pending.filter((item: any) => item.request_type === "krankenstand").length,
      emergencyRequests: pending.filter((item: any) => item.request_type === "notfall").length,
      missingContracts: missingContractNames.length,
      newApplications: applicationsResult.count || applicationsResult.data?.length || 0,
    });

    const key = JSON.stringify({ facts, names: missingContractNames });
    if (cached && cached.key === key && Date.now() - cached.at < CACHE_MS) {
      return NextResponse.json({ response: cached.response, source: cached.source });
    }

    // Only aggregated counts go to the model: no names, no personal data.
    let response = deterministicTodoText(facts, missingContractNames);
    let source = "deterministic-local";
    const ai = await requestFastJson<{ text: string }>({
      system: TODO_SYSTEM_PROMPT,
      user: JSON.stringify(facts),
      maxTokens: 700,
      timeoutMs: 8000,
    });
    if (ai.ok) {
      const text = validateTodoText(ai.data?.text, facts);
      if (text) {
        response = missingContractNames.length
          ? `${text}\n\nOhne aktiven Dienstvertrag: ${missingContractNames.join(", ")}.`
          : text;
        source = ai.model;
      }
    }

    cached = { key, at: Date.now(), response, source };
    return NextResponse.json({ response, source });
  } catch {
    return NextResponse.json({ error: "todo summary unavailable" }, { status: 500 });
  }
}
