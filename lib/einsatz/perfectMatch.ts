// Perfect Match: hard availability filters + transparent scoring.
// The optional AI step only re-orders the already qualified candidates and
// receives pseudonymised features (K1, K2 …), never names or contact data.

export const MAX_DISTANCE_KM = 70;

export type InviteState = "invited" | "applied" | "withdrawn" | "rejected" | "accepted" | "verstanden" | null;

export type MatchCandidateInput = {
  userId: string;
  name: string;
  phone: string;
  region: string | null;
  distanceKm: number | null;
  distanceSource: "geo" | "plz" | null;
  workingDays: string[] | null;
  isStamm: boolean;
  marketVisits: number;
  weekCount: number;
  busySameDay: boolean;
  absent: boolean;
  alreadyAssignedHere: boolean;
  inviteState: InviteState;
  sameDayInvites: number;
};

export type ExclusionReason = "assigned" | "busy" | "absent" | "declined" | "far";

export type ScoredCandidate = MatchCandidateInput & {
  score: number;
  wunschtag: boolean | null;
  chips: string[];
  reasoning: string;
};

const WEEKDAYS = ["So", "Mo", "Di", "Mi", "Do", "Fr", "Sa"];

// Assignments store local wall-clock time as UTC, so the UTC weekday is the local one.
export function weekdayShort(startTs: string): string {
  return WEEKDAYS[new Date(startTs).getUTCDay()];
}

export function exclusionReason(candidate: MatchCandidateInput, targetRegion: string | null): ExclusionReason | null {
  if (candidate.alreadyAssignedHere) return "assigned";
  if (candidate.busySameDay) return "busy";
  if (candidate.absent) return "absent";
  if (candidate.inviteState === "withdrawn") return "declined";
  if (candidate.distanceSource === "geo" && candidate.distanceKm !== null) {
    return candidate.distanceKm > MAX_DISTANCE_KM ? "far" : null;
  }
  // Without real coordinates, stay inside the market's region unless the
  // postal-code estimate says it is close.
  const sameRegion = !targetRegion || !candidate.region || candidate.region === targetRegion;
  if (sameRegion) return null;
  return candidate.distanceKm !== null && candidate.distanceKm <= 25 ? null : "far";
}

export function formatKm(candidate: Pick<MatchCandidateInput, "distanceKm" | "distanceSource">): string | null {
  if (candidate.distanceKm === null) return null;
  const km = candidate.distanceKm < 10 ? candidate.distanceKm.toFixed(1).replace(".", ",") : String(Math.round(candidate.distanceKm));
  return candidate.distanceSource === "geo" ? `${km} km` : `ca. ${km} km`;
}

export function scoreCandidate(candidate: MatchCandidateInput, weekday: string): ScoredCandidate {
  let score = 20;
  if (candidate.distanceKm === null) score += 10;
  else score += Math.max(0, 40 * (1 - candidate.distanceKm / 60));
  if (candidate.isStamm) score += 25;
  score += Math.min(candidate.marketVisits, 8) * 2;
  if (candidate.inviteState === "applied") score += 12;
  else if (candidate.inviteState === "invited") score += 4;
  const days = (candidate.workingDays || []).filter(Boolean);
  const wunschtag = days.length > 0 ? days.includes(weekday) : null;
  if (wunschtag === true) score += 8;
  if (wunschtag === false) score -= 18;
  score -= Math.min(candidate.weekCount * 3, 15);
  if (candidate.sameDayInvites > 0) score -= 8;
  score = Math.round(Math.max(0, Math.min(100, score)));

  const chips: string[] = [];
  const km = formatKm(candidate);
  if (km) chips.push(km);
  if (candidate.isStamm) chips.push("Stammpromotor");
  if (candidate.inviteState === "applied") chips.push("Hat zugesagt");
  else if (candidate.inviteState === "invited") chips.push("Schon angefragt");
  if (candidate.marketVisits > 0) chips.push(`${candidate.marketVisits}× im Markt`);
  if (wunschtag === true) chips.push("Wunschtag");
  if (wunschtag === false) chips.push("Kein Wunschtag");
  chips.push(candidate.weekCount === 0 ? "Diese Woche frei" : candidate.weekCount === 1 ? "1 Einsatz diese Woche" : `${candidate.weekCount} Einsätze diese Woche`);
  if (candidate.sameDayInvites > 0) chips.push("Offene Anfrage am selben Tag");

  return { ...candidate, score, wunschtag, chips, reasoning: deterministicReason(candidate, wunschtag) };
}

function deterministicReason(candidate: MatchCandidateInput, wunschtag: boolean | null): string {
  const parts: string[] = [];
  const km = formatKm(candidate);
  parts.push(km ? `Wohnt ${km} vom Markt entfernt` : "Wohnt in der Region");
  if (candidate.isStamm) parts.push("ist Stammpromotor:in hier");
  if (candidate.marketVisits > 0) parts.push(`war schon ${candidate.marketVisits}× in diesem Markt`);
  if (candidate.inviteState === "applied") parts.push("hat bereits zugesagt");
  if (wunschtag === true) parts.push("arbeitet gern an diesem Wochentag");
  if (wunschtag === false) parts.push("hat diesen Wochentag nicht als Wunschtag angegeben");
  parts.push(candidate.weekCount === 0 ? "ist diese Woche noch frei" : candidate.weekCount === 1 ? "hat diese Woche 1 Einsatz" : `hat diese Woche ${candidate.weekCount} Einsätze`);
  return `${parts.join(", ")}.`;
}

export function rankCandidates(candidates: MatchCandidateInput[], targetRegion: string | null, weekday: string) {
  const excluded: Record<ExclusionReason, number> = { assigned: 0, busy: 0, absent: 0, declined: 0, far: 0 };
  const qualified: ScoredCandidate[] = [];
  for (const candidate of candidates) {
    const reason = exclusionReason(candidate, targetRegion);
    if (reason) {
      excluded[reason] += 1;
      continue;
    }
    qualified.push(scoreCandidate(candidate, weekday));
  }
  qualified.sort((left, right) =>
    right.score - left.score
    || (left.distanceKm ?? 999) - (right.distanceKm ?? 999)
    || left.name.localeCompare(right.name, "de-AT")
  );
  return { qualified, excluded };
}

// Pseudonymised rows for the AI step: tokens instead of people.
export function buildAiRows(candidates: ScoredCandidate[]) {
  return candidates.map((candidate, index) => ({
    id: `K${index + 1}`,
    km: candidate.distanceKm === null ? null : Math.round(candidate.distanceKm * 10) / 10,
    km_geschaetzt: candidate.distanceSource !== "geo",
    stammpromotor: candidate.isStamm,
    einsaetze_in_diesem_markt_12m: candidate.marketVisits,
    wunschtag: candidate.wunschtag,
    einsaetze_diese_woche: candidate.weekCount,
    hat_zugesagt: candidate.inviteState === "applied",
    schon_angefragt: candidate.inviteState === "invited",
    offene_anfrage_selber_tag: candidate.sameDayInvites > 0,
    punkte: candidate.score,
  }));
}

export const PERFECT_MATCH_SYSTEM_PROMPT = [
  "Du hilfst bei der Einsatzplanung von Promotor:innen in Elektronikmärkten.",
  "Du bekommst bereits geprüfte, freie Kandidat:innen als anonyme IDs (K1, K2 …) mit Fakten.",
  "Ranke sie vom besten zum schlechtesten. Wichtig in dieser Reihenfolge: kurze Anfahrt (km),",
  "Stammpromotor:in, Erfahrung in genau diesem Markt, hat schon zugesagt, Wunschtag, faire Verteilung",
  "(wenige Einsätze diese Woche), keine offene Anfrage am selben Tag.",
  'Antworte nur mit JSON: {"ranking":[{"id":"K1","grund":"…"}]}.',
  "grund: ein kurzer deutscher Satz (max. 18 Wörter) in der Du-Form über die Person, nur mit Fakten aus den Daten, ohne IDs, ohne Punkte.",
].join(" ");

// Applies the AI order safely: unknown ids are ignored, missing ones keep
// their deterministic order at the end, reasons are length-limited.
export function applyAiRanking(candidates: ScoredCandidate[], data: unknown): { list: ScoredCandidate[]; applied: boolean } {
  const ranking = Array.isArray((data as any)?.ranking) ? (data as any).ranking : null;
  if (!ranking) return { list: candidates, applied: false };
  const byToken = new Map(candidates.map((candidate, index) => [`K${index + 1}`, candidate]));
  const seen = new Set<string>();
  const ordered: ScoredCandidate[] = [];
  for (const entry of ranking) {
    const token = String(entry?.id || "").trim().toUpperCase();
    const candidate = byToken.get(token);
    if (!candidate || seen.has(token)) continue;
    seen.add(token);
    const reason = String(entry?.grund || "").replace(/\s+/g, " ").trim().slice(0, 220);
    ordered.push(reason && !/\bK\d+\b/.test(reason) ? { ...candidate, reasoning: reason } : candidate);
  }
  if (ordered.length === 0) return { list: candidates, applied: false };
  candidates.forEach((candidate, index) => {
    if (!seen.has(`K${index + 1}`)) ordered.push(candidate);
  });
  return { list: ordered, applied: true };
}
