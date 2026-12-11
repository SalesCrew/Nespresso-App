import { NextResponse } from "next/server";

import { FAST_AI_MODEL, requestFastJson } from "@/lib/ai/fastJson";
import { requireAdmin } from "@/lib/auth/routeGuards";
import {
  ensureGeoPoints,
  estimatePlzDistanceKm,
  haversineKm,
  loadGeoPoints,
  marketKey,
  normalizePlz,
  plzKey,
  type GeoRequest,
} from "@/lib/einsatz/geo";
import {
  applyAiRanking,
  buildAiRows,
  formatKm,
  PERFECT_MATCH_SYSTEM_PROMPT,
  rankCandidates,
  weekdayShort,
  type InviteState,
  type MatchCandidateInput,
} from "@/lib/einsatz/perfectMatch";
import { createSupabaseServiceClient } from "@/lib/supabase/service";

const AI_CANDIDATES = 8;
const CHUNK = 150;

function chunks<T>(values: T[], size = CHUNK): T[][] {
  const out: T[][] = [];
  for (let index = 0; index < values.length; index += size) out.push(values.slice(index, index + size));
  return out;
}

async function selectIn(service: any, table: string, columns: string, column: string, values: string[]) {
  const rows: any[] = [];
  for (const part of chunks([...new Set(values)])) {
    if (part.length === 0) continue;
    const { data, error } = await service.from(table).select(columns).in(column, part);
    if (error) throw error;
    rows.push(...(data || []));
  }
  return rows;
}

function dayKeyOf(ts: string) {
  return new Date(ts).toISOString().slice(0, 10);
}

function addDays(dayKey: string, days: number) {
  const date = new Date(`${dayKey}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

function weekStartKey(dayKey: string) {
  const day = new Date(`${dayKey}T00:00:00.000Z`).getUTCDay();
  return addDays(dayKey, day === 0 ? -6 : 1 - day);
}

function clusterFromPostalCode(postalCode: string | null): string | null {
  const value = Number.parseInt(String(postalCode || ""), 10);
  if (!Number.isFinite(value)) return null;
  if (value < 4000 || (value >= 7000 && value < 8000)) return "wien-noe-bgl";
  if (value < 5000) return "oberoesterreich";
  if (value < 6000) return "salzburg";
  if (value < 7000) return value >= 6700 ? "vorarlberg" : "tirol";
  if (value < 9000) return "steiermark";
  return "kaernten";
}

export async function POST(request: Request) {
  const auth = await requireAdmin();
  if (!auth.ok) return auth.response;

  try {
    const body = await request.json().catch(() => ({}));
    const assignmentId = String(body?.assignmentId || "");
    const maxRecommendations = Math.min(12, Math.max(1, Number(body?.maxRecommendations) || 8));
    if (!assignmentId) return NextResponse.json({ error: "assignmentId required" }, { status: 400 });

    const service = createSupabaseServiceClient();
    const { data: assignment } = await service
      .from("assignments")
      .select("id, start_ts, end_ts, postal_code, region, matched_market_id, location_text, status")
      .eq("id", assignmentId)
      .maybeSingle();
    if (!assignment) return NextResponse.json({ error: "Assignment not found" }, { status: 404 });

    let market: any = null;
    if (assignment.matched_market_id) {
      const { data } = await service
        .from("markets")
        .select("id, name, address, plz, city, cluster, stamm_promotor_id")
        .eq("id", assignment.matched_market_id)
        .maybeSingle();
      market = data;
    }

    const marketPlz = normalizePlz(market?.plz) || normalizePlz(assignment.postal_code);
    const targetRegion = String(market?.cluster || assignment.region || clusterFromPostalCode(marketPlz) || "") || null;
    const dayKey = dayKeyOf(assignment.start_ts);
    const weekday = weekdayShort(assignment.start_ts);
    const weekStart = weekStartKey(dayKey);

    const { data: users, error: usersError } = await service
      .from("user_profiles")
      .select("user_id, display_name, phone")
      .eq("role", "promotor")
      .eq("deleted", false);
    if (usersError) throw usersError;
    const userIds = (users || []).map((user: any) => String(user.user_id));

    const profiles = userIds.length
      ? await selectIn(service, "promotor_profiles", "user_id, phone, postal_code, region, working_days", "user_id", userIds)
      : [];
    const profileByUser = new Map(profiles.map((profile: any) => [String(profile.user_id), profile]));

    // Assignments in the target week (covers the target day) and their participants.
    const { data: weekAssignments, error: weekError } = await service
      .from("assignments")
      .select("id, start_ts, end_ts, status")
      .gte("start_ts", `${weekStart}T00:00:00.000Z`)
      .lt("start_ts", `${addDays(weekStart, 7)}T00:00:00.000Z`);
    if (weekError) throw weekError;
    const liveWeek = (weekAssignments || []).filter((item: any) => item.status !== "cancelled");
    const weekIds = liveWeek.map((item: any) => String(item.id));
    const sameDayIds = new Set(liveWeek.filter((item: any) => dayKeyOf(item.start_ts) === dayKey).map((item: any) => String(item.id)));
    const weekParticipants = await selectIn(service, "assignment_participants", "assignment_id, user_id", "assignment_id", [...weekIds, assignmentId]);

    const weekCount = new Map<string, number>();
    const busySameDay = new Set<string>();
    const assignedHere = new Set<string>();
    for (const row of weekParticipants) {
      const userId = String(row.user_id);
      const id = String(row.assignment_id);
      if (id === assignmentId) {
        assignedHere.add(userId);
        continue;
      }
      if (!weekIds.includes(id)) continue;
      weekCount.set(userId, (weekCount.get(userId) || 0) + 1);
      if (sameDayIds.has(id)) busySameDay.add(userId);
    }

    // Experience in this market over the last 12 months.
    const marketVisits = new Map<string, number>();
    if (market?.id) {
      const since = new Date(Date.now() - 365 * 86_400_000).toISOString();
      const { data: pastAtMarket } = await service
        .from("assignments")
        .select("id")
        .eq("matched_market_id", market.id)
        .gte("start_ts", since)
        .lt("start_ts", new Date().toISOString());
      const pastIds = (pastAtMarket || []).map((item: any) => String(item.id));
      const pastParticipants = await selectIn(service, "assignment_participants", "assignment_id, user_id", "assignment_id", pastIds);
      for (const row of pastParticipants) {
        const userId = String(row.user_id);
        marketVisits.set(userId, (marketVisits.get(userId) || 0) + 1);
      }
    }

    // Invitations: state for this Einsatz and open requests on the same day.
    const inviteRows = await selectIn(service, "assignment_invitations", "assignment_id, user_id, status", "assignment_id", [assignmentId, ...sameDayIds]);
    const inviteState = new Map<string, InviteState>();
    const sameDayInvites = new Map<string, number>();
    for (const row of inviteRows) {
      const userId = String(row.user_id);
      if (String(row.assignment_id) === assignmentId) inviteState.set(userId, row.status as InviteState);
      else if (row.status === "invited" || row.status === "applied") sameDayInvites.set(userId, (sameDayInvites.get(userId) || 0) + 1);
    }

    // Krankenstand / Urlaub covering the day.
    const absent = new Set<string>();
    const { data: absences } = await service
      .from("active_special_status")
      .select("user_id, started_at, ended_at, is_active")
      .lt("started_at", `${addDays(dayKey, 1)}T00:00:00.000Z`);
    const dayStartMs = Date.parse(`${dayKey}T00:00:00.000Z`) - 2 * 3_600_000;
    for (const row of absences || []) {
      const endedMs = row.ended_at ? Date.parse(row.ended_at) : null;
      if (endedMs === null ? row.is_active !== false : endedMs > dayStartMs) absent.add(String(row.user_id));
    }

    // Distances: market by address, promotors by postal code only.
    const promotorPlz = new Map<string, string | null>(userIds.map((id) => [id, normalizePlz((profileByUser.get(id) as any)?.postal_code)]));
    const plzValues = [...new Set([...promotorPlz.values()].filter(Boolean) as string[])];
    const geoKeys = [...plzValues.map(plzKey), ...(market?.id ? [marketKey(market.id)] : []), ...(marketPlz ? [plzKey(marketPlz)] : [])];
    const points = await loadGeoPoints(service, geoKeys);
    const geoRequests: GeoRequest[] = [];
    if (market?.id && market.address) {
      const label = `${market.address}, ${market.plz} ${market.city}`;
      geoRequests.push({ key: marketKey(market.id), label, query: { street: String(market.address), postalcode: String(market.plz || ""), city: String(market.city || "") } });
    } else if (marketPlz) {
      geoRequests.push({ key: plzKey(marketPlz), label: marketPlz, query: { postalcode: marketPlz } });
    }
    for (const plz of plzValues) geoRequests.push({ key: plzKey(plz), label: plz, query: { postalcode: plz } });
    await ensureGeoPoints(service, geoRequests, points, { budget: 3 });
    const marketPoint = (market?.id && points.get(marketKey(market.id))) || (marketPlz && points.get(plzKey(marketPlz))) || null;

    const userById = new Map((users || []).map((user: any) => [String(user.user_id), user]));
    const candidates: MatchCandidateInput[] = userIds.map((userId) => {
      const profile = profileByUser.get(userId) as any;
      const user = userById.get(userId) as any;
      const plz = promotorPlz.get(userId) || null;
      const home = plz ? points.get(plzKey(plz)) : undefined;
      let distanceKm: number | null = null;
      let distanceSource: "geo" | "plz" | null = null;
      if (marketPoint && home) {
        distanceKm = haversineKm(marketPoint, home);
        distanceSource = "geo";
      } else {
        distanceKm = estimatePlzDistanceKm(plz, marketPlz);
        distanceSource = distanceKm === null ? null : "plz";
      }
      return {
        userId,
        name: String(user?.display_name || "Unbekannt"),
        phone: String(profile?.phone || user?.phone || ""),
        region: profile?.region ? String(profile.region) : clusterFromPostalCode(plz),
        distanceKm,
        distanceSource,
        workingDays: Array.isArray(profile?.working_days) ? profile.working_days.map(String) : null,
        isStamm: market?.stamm_promotor_id === userId,
        marketVisits: marketVisits.get(userId) || 0,
        weekCount: weekCount.get(userId) || 0,
        busySameDay: busySameDay.has(userId),
        absent: absent.has(userId),
        alreadyAssignedHere: assignedHere.has(userId),
        inviteState: inviteState.get(userId) ?? null,
        sameDayInvites: sameDayInvites.get(userId) || 0,
      };
    });

    const { qualified, excluded } = rankCandidates(candidates, targetRegion, weekday);
    let shortlist = qualified.slice(0, Math.max(maxRecommendations, AI_CANDIDATES));
    let ai: { used: boolean; model: string; reason?: string } = { used: false, model: FAST_AI_MODEL };
    if (shortlist.length > 1) {
      const head = shortlist.slice(0, AI_CANDIDATES);
      const response = await requestFastJson<{ ranking: { id: string; grund: string }[] }>({
        system: PERFECT_MATCH_SYSTEM_PROMPT,
        user: JSON.stringify({ wochentag: weekday, kandidaten: buildAiRows(head) }),
        maxTokens: 900,
        timeoutMs: 9000,
      });
      if (response.ok) {
        const ranked = applyAiRanking(head, response.data);
        if (ranked.applied) {
          shortlist = [...ranked.list, ...shortlist.slice(AI_CANDIDATES)];
          ai = { used: true, model: response.model };
        } else {
          ai = { used: false, model: FAST_AI_MODEL, reason: "invalid_answer" };
        }
      } else {
        ai = { used: false, model: FAST_AI_MODEL, reason: response.reason };
      }
    }

    const recommendations = shortlist.slice(0, maxRecommendations).map((candidate, index) => ({
      keyword: `promotor_${candidate.userId.slice(0, 8)}`,
      promotorId: candidate.userId,
      promotorName: candidate.name,
      phone: candidate.phone,
      rank: index + 1,
      score: candidate.score,
      confidence: candidate.score / 100,
      distanceKm: candidate.distanceKm === null ? null : Math.round(candidate.distanceKm * 10) / 10,
      distanceLabel: formatKm(candidate),
      chips: candidate.chips,
      reasoning: candidate.reasoning,
      inviteState: candidate.inviteState,
      isStamm: candidate.isStamm,
    }));

    return NextResponse.json({
      success: true,
      assignmentId,
      context: {
        market: market?.name || assignment.location_text || "",
        date: dayKey,
        weekday,
        start: new Date(assignment.start_ts).toISOString().slice(11, 16),
        end: new Date(assignment.end_ts).toISOString().slice(11, 16),
        region: targetRegion,
      },
      qualifiedCount: qualified.length,
      excluded,
      recommendations,
      ai,
      source: ai.used ? "ai" : "rules",
      timestamp: new Date().toISOString(),
    });
  } catch {
    return NextResponse.json({ error: "Recommendation failed" }, { status: 500 });
  }
}
