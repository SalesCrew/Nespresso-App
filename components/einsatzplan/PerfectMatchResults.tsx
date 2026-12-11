"use client";

import { useState } from "react";
import { Check, Loader2, Send, Sparkles, UserCheck } from "lucide-react";

export type PerfectMatchRecommendation = {
  keyword: string;
  promotorId: string;
  promotorName: string;
  phone?: string;
  rank: number;
  score: number;
  distanceLabel: string | null;
  chips: string[];
  reasoning: string;
  inviteState: string | null;
  isStamm: boolean;
};

export type PerfectMatchResult = {
  assignmentId: string;
  context?: { market: string; date: string; weekday: string; start: string; end: string };
  qualifiedCount?: number;
  excluded?: Partial<Record<"assigned" | "busy" | "absent" | "declined" | "far", number>>;
  recommendations: PerfectMatchRecommendation[];
  ai?: { used: boolean; model: string; reason?: string };
};

type Props = {
  loading: boolean;
  error: string | null;
  result: PerfectMatchResult | null;
  invited: Set<string>;
  assignedId: string | null;
  busyId: string | null;
  onInvite: (recommendations: PerfectMatchRecommendation[]) => void;
  onAssign: (recommendation: PerfectMatchRecommendation) => void;
};

const MEDALS: Record<number, string> = {
  1: "linear-gradient(135deg, #EEB34B 0%, #FFED99 25%, #FCD33D 50%, #FAF995 75%, #EFC253 100%)",
  2: "linear-gradient(135deg, #DEDFE1 0%, #BCBDC1 25%, #ECEEED 75%, #B6BCBC 100%)",
  3: "linear-gradient(135deg, #BD965D 0%, #99774A 25%, #DEBF93 75%, #AC9071 100%)",
};

const EXCLUDED_LABELS: [keyof NonNullable<PerfectMatchResult["excluded"]>, string][] = [
  ["busy", "belegt"],
  ["absent", "abwesend"],
  ["declined", "abgesagt"],
  ["far", "zu weit"],
];

function formatDay(date?: string, weekday?: string) {
  if (!date) return "";
  const [, month, day] = date.split("-");
  return `${weekday ? `${weekday} ` : ""}${day}.${month}.`;
}

function canBeInvited(recommendation: PerfectMatchRecommendation, invited: Set<string>) {
  return !invited.has(recommendation.promotorId) && recommendation.inviteState !== "invited" && recommendation.inviteState !== "applied";
}

export default function PerfectMatchResults({ loading, error, result, invited, assignedId, busyId, onInvite, onAssign }: Props) {
  const [expanded, setExpanded] = useState<string | null>(null);

  if (loading) {
    return (
      <div className="flex flex-col items-center justify-center py-20 text-sm text-gray-500">
        <div className="relative h-9 w-9 mb-3">
          <div className="absolute inset-0 rounded-full border border-gray-200" />
          <div className="absolute inset-0 rounded-full border-2 border-transparent border-t-green-500 animate-spin" style={{ animationDuration: "900ms" }} />
        </div>
        Suche die besten Promotoren…
      </div>
    );
  }

  if (error) {
    return <div className="text-red-600 text-xs p-2 bg-red-50 rounded-lg">{error}</div>;
  }

  if (!result) {
    return (
      <div className="text-center py-16 px-4">
        <Sparkles className="h-7 w-7 text-gray-300 mx-auto mb-3" />
        <p className="text-sm font-medium text-gray-600 mb-1">Einsatz anklicken</p>
        <p className="text-xs text-gray-400 leading-relaxed">Perfect Match zeigt dir die freien Promotoren in der Nähe, beste zuerst.</p>
      </div>
    );
  }

  const excludedText = EXCLUDED_LABELS
    .map(([key, label]) => (result.excluded?.[key] ? `${result.excluded[key]} ${label}` : null))
    .filter(Boolean)
    .join(" · ");
  const topToInvite = result.recommendations.slice(0, 3).filter((rec) => canBeInvited(rec, invited));

  return (
    <div className="flex flex-col gap-2" data-testid="perfect-match-results">
      {result.context && (
        <div className="px-1 pb-2 border-b border-gray-100">
          <p className="text-xs font-semibold text-gray-900 truncate" title={result.context.market}>{result.context.market}</p>
          <p className="text-[11px] text-gray-500">
            {formatDay(result.context.date, result.context.weekday)} · {result.context.start}–{result.context.end}
          </p>
          <p className="text-[11px] text-gray-400 mt-1">
            {result.qualifiedCount ?? result.recommendations.length} frei{excludedText ? ` · ${excludedText}` : ""}
          </p>
          <div className="flex items-center justify-between mt-2">
            <span
              className={`text-[10px] px-2 py-0.5 rounded-full border ${result.ai?.used ? "border-green-200 bg-green-50 text-green-700" : "border-gray-200 bg-gray-50 text-gray-500"}`}
              title={result.ai?.used ? `Sortiert mit ${result.ai.model}` : "Die KI ist gerade nicht erreichbar, sortiert nach Entfernung, Erfahrung und Auslastung."}
            >
              {result.ai?.used ? "KI-Ranking" : "Regel-Ranking"}
            </span>
            {topToInvite.length > 0 && (
              <button
                type="button"
                onClick={() => onInvite(topToInvite)}
                disabled={busyId !== null}
                className="text-[11px] font-medium text-blue-600 hover:text-blue-700 disabled:opacity-50 inline-flex items-center gap-1"
              >
                <Send className="h-3 w-3" />
                Top {topToInvite.length} anfragen
              </button>
            )}
          </div>
        </div>
      )}

      {result.recommendations.length === 0 ? (
        <div className="text-center py-10 px-3">
          <p className="text-sm font-medium text-gray-600 mb-1">Niemand frei</p>
          <p className="text-xs text-gray-400">Für diesen Tag ist in der Nähe niemand verfügbar.</p>
        </div>
      ) : (
        result.recommendations.map((rec) => {
          const isOpen = expanded === rec.promotorId;
          const isAssigned = assignedId === rec.promotorId;
          const isInvited = invited.has(rec.promotorId) || rec.inviteState === "invited";
          const isBusy = busyId === rec.promotorId;
          return (
            <div
              key={rec.promotorId}
              className={`rounded-lg border transition-colors ${isAssigned ? "border-green-200 bg-green-50/60" : "border-gray-100 bg-white hover:border-gray-200"}`}
            >
              <div
                role="button"
                tabIndex={0}
                onClick={() => setExpanded(isOpen ? null : rec.promotorId)}
                onKeyDown={(event) => { if (event.key === "Enter") setExpanded(isOpen ? null : rec.promotorId); }}
                className="flex items-start gap-2 p-2.5 cursor-pointer"
              >
                <div
                  className={`mt-0.5 h-5 w-5 rounded-full flex items-center justify-center text-[10px] font-bold flex-shrink-0 ${rec.rank <= 3 ? "text-white" : "bg-gray-100 text-gray-500"}`}
                  style={rec.rank <= 3 ? { background: MEDALS[rec.rank] } : undefined}
                >
                  {rec.rank}
                </div>
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="text-sm font-medium text-gray-900 truncate">{rec.promotorName}</span>
                    <span className="ml-auto text-[10px] text-gray-400 flex-shrink-0">{rec.score}%</span>
                  </div>
                  <div className="flex flex-wrap gap-1 mt-1">
                    {rec.chips.slice(0, isOpen ? rec.chips.length : 3).map((chip) => (
                      <span
                        key={chip}
                        className={`text-[10px] px-1.5 py-0.5 rounded ${chip === "Hat zugesagt" || chip === "Stammpromotor" ? "bg-green-50 text-green-700" : chip === "Kein Wunschtag" || chip.startsWith("Offene Anfrage") ? "bg-amber-50 text-amber-700" : "bg-gray-50 text-gray-600"}`}
                      >
                        {chip}
                      </span>
                    ))}
                  </div>
                </div>
              </div>
              {isOpen && (
                <div className="px-2.5 pb-2.5 pl-9">
                  <p className="text-xs text-gray-600 leading-relaxed mb-2">{rec.reasoning}</p>
                  <div className="flex gap-1.5">
                    <button
                      type="button"
                      disabled={isBusy || isInvited || rec.inviteState === "applied"}
                      onClick={(event) => { event.stopPropagation(); onInvite([rec]); }}
                      className="flex-1 inline-flex items-center justify-center gap-1 rounded-md border border-gray-200 px-2 py-1.5 text-[11px] text-gray-700 hover:bg-gray-50 disabled:opacity-50"
                    >
                      {isInvited ? <Check className="h-3 w-3 text-green-600" /> : <Send className="h-3 w-3" />}
                      {isInvited ? "Angefragt" : rec.inviteState === "applied" ? "Hat zugesagt" : "Anfragen"}
                    </button>
                    <button
                      type="button"
                      disabled={isBusy || isAssigned}
                      onClick={(event) => { event.stopPropagation(); onAssign(rec); }}
                      className="flex-1 inline-flex items-center justify-center gap-1 rounded-md bg-green-600 px-2 py-1.5 text-[11px] font-medium text-white hover:bg-green-700 disabled:opacity-60"
                    >
                      {isBusy ? <Loader2 className="h-3 w-3 animate-spin" /> : <UserCheck className="h-3 w-3" />}
                      {isAssigned ? "Zugewiesen" : "Zuweisen"}
                    </button>
                  </div>
                </div>
              )}
            </div>
          );
        })
      )}
    </div>
  );
}
