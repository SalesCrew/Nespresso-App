"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Card, CardContent } from "@/components/ui/card";
import { Check, CheckCheck, Inbox, Loader2, RefreshCw, Sparkles, X } from "lucide-react";
import { applyConfirmResults, removeHandled, slotKey, withLiveBlockReasons } from "@/lib/einsatz/invitationInbox";

type InboxItem = {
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
};

type InboxGroup = { userId: string; name: string; latestResponse: string | null; items: InboxItem[]; confirmable: number };

type DeclinedItem = {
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

type InboxData = { accepted: InboxGroup[]; declined: DeclinedItem[]; counts: { accepted: number; declined: number; confirmable: number } };

export type InboxConfirmed = { assignmentId: string; userId: string; name: string; kind: "lead" | "buddy" };

type Props = {
  onConfirmed?: (confirmed: InboxConfirmed[]) => void;
  onFindReplacement?: (assignmentId: string) => void;
};

const WEEKDAYS = ["So", "Mo", "Di", "Mi", "Do", "Fr", "Sa"];
const REFRESH_MS = 30_000;

// Assignments store local wall-clock time as UTC.
function formatSlot(start: string, end: string) {
  const s = new Date(start);
  const e = new Date(end);
  const pad = (value: number) => String(value).padStart(2, "0");
  return {
    day: `${WEEKDAYS[s.getUTCDay()]} ${pad(s.getUTCDate())}.${pad(s.getUTCMonth() + 1)}.`,
    time: `${pad(s.getUTCHours())}:${pad(s.getUTCMinutes())}–${pad(e.getUTCHours())}:${pad(e.getUTCMinutes())}`,
  };
}

function relativeTime(iso: string | null) {
  if (!iso) return "";
  const minutes = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 60_000));
  if (minutes < 2) return "gerade eben";
  if (minutes < 60) return `vor ${minutes} Min.`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `vor ${hours} Std.`;
  const days = Math.round(hours / 24);
  return days === 1 ? "gestern" : `vor ${days} Tagen`;
}

function initials(name: string) {
  return name.split(/\s+/).filter(Boolean).slice(0, 2).map((part) => part[0]?.toUpperCase()).join("") || "?";
}

const itemKey = (item: { assignmentId: string; userId: string }) => `${item.assignmentId}:${item.userId}`;

export default function InvitationInbox({ onConfirmed, onFindReplacement }: Props) {
  const [data, setData] = useState<InboxData | null>(null);
  const [tab, setTab] = useState<"accepted" | "declined">("accepted");
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [pending, setPending] = useState<Set<string>>(new Set());
  // Slots (Einsatz + lead/buddy) with a confirmation in flight: every other
  // Zusage for that slot is locked at once, so it cannot be confirmed twice.
  const [lockedSlots, setLockedSlots] = useState<Set<string>>(new Set());
  const [notice, setNotice] = useState<string | null>(null);
  const busyRef = useRef(0);

  const load = useCallback(async (silent = false) => {
    if (busyRef.current > 0) return;
    if (!silent) setRefreshing(true);
    try {
      const res = await fetch("/api/admin/invitation-inbox", { cache: "no-store" });
      if (res.ok) {
        const next: InboxData = await res.json();
        // A poll that started before an action may answer after it; skip it.
        if (busyRef.current === 0) setData({ ...next, accepted: withLiveBlockReasons(next.accepted) });
      }
    } catch {
      // keep the last state
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    load(true);
    const timer = setInterval(() => { if (document.visibilityState === "visible") load(true); }, REFRESH_MS);
    const onFocus = () => load(true);
    window.addEventListener("focus", onFocus);
    return () => { clearInterval(timer); window.removeEventListener("focus", onFocus); };
  }, [load]);

  const act = useCallback(async (action: "confirm" | "decline" | "dismiss", items: { assignmentId: string; userId: string; name?: string; kind?: "lead" | "buddy" }[]) => {
    if (items.length === 0) return;
    busyRef.current += 1;
    setNotice(null);
    setPending((prev) => new Set([...prev, ...items.map(itemKey)]));
    const slots = action === "confirm" ? items.map(slotKey) : [];
    if (slots.length > 0) setLockedSlots((prev) => new Set([...prev, ...slots]));
    try {
      const res = await fetch("/api/admin/invitation-inbox", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, items: items.map(({ assignmentId, userId }) => ({ assignmentId, userId })) }),
      });
      const body = await res.json().catch(() => ({}));
      const results: { assignmentId: string; userId: string; result: string }[] = body.results || [];
      const done = new Set(results.filter((row) => row.result === "ok").map(itemKey));
      const failed = results.filter((row) => row.result !== "ok");
      const doneItems = items.filter((item) => done.has(itemKey(item)));
      const staffedKeys = new Set(failed.filter((row) => row.result === "staffed").map(itemKey));
      const staffedItems = items.filter((item) => staffedKeys.has(itemKey(item)));
      if (!res.ok) setNotice("Das hat nicht geklappt. Bitte nochmal versuchen.");
      else if (failed.length > 0) {
        const staffed = failed.filter((row) => row.result === "staffed").length;
        setNotice(staffed > 0
          ? `${staffed} Einsatz/Einsätze waren inzwischen schon besetzt und wurden übersprungen.`
          : `${failed.length} Rückmeldung(en) waren nicht mehr offen und wurden übersprungen.`);
      }
      if (action === "confirm" && onConfirmed) {
        onConfirmed(items.filter((item) => done.has(itemKey(item))).map((item) => ({
          assignmentId: item.assignmentId,
          userId: item.userId,
          name: item.name || "",
          kind: item.kind || "lead",
        })));
      }
      // Update every card right away, then sync with the server.
      setData((prev) => prev && {
        ...prev,
        ...(action === "confirm" ? applyConfirmResults(prev, doneItems, staffedItems) : removeHandled(prev, doneItems)),
      });
    } catch {
      setNotice("Das hat nicht geklappt. Bitte nochmal versuchen.");
    } finally {
      setPending((prev) => {
        const next = new Set(prev);
        items.forEach((item) => next.delete(itemKey(item)));
        return next;
      });
      if (slots.length > 0) {
        setLockedSlots((prev) => {
          const next = new Set(prev);
          slots.forEach((slot) => next.delete(slot));
          return next;
        });
      }
      busyRef.current -= 1;
      load(true);
    }
  }, [load, onConfirmed]);

  const acceptedCount = useMemo(() => (data?.accepted || []).reduce((sum, group) => sum + group.items.length, 0), [data]);
  const declinedCount = data?.declined.length || 0;

  return (
    <Card
      className="border-0 w-full bg-gradient-to-br from-white to-blue-50/40"
      style={{ boxShadow: "0 1px 3px 0 rgba(59, 130, 246, 0.15), 0 1px 2px 0 rgba(96, 165, 250, 0.1)" }}
      data-testid="invitation-inbox"
    >
      <CardContent className="p-6">
        <div className="flex items-start justify-between gap-4 mb-5">
          <div>
            <h3 className="text-lg font-semibold text-gray-900 mb-1">Rückmeldungen</h3>
            <p className="text-sm text-gray-500">Zusagen und Absagen auf deine Anfragen, direkt hier bestätigen</p>
          </div>
          <div className="flex items-center gap-2">
            <div className="flex rounded-lg border border-gray-200 bg-white p-0.5 text-sm">
              {([
                ["accepted", `Zusagen${acceptedCount ? ` (${acceptedCount})` : ""}`],
                ["declined", `Absagen${declinedCount ? ` (${declinedCount})` : ""}`],
              ] as const).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setTab(key)}
                  className={`px-3 py-1.5 rounded-md transition-colors ${tab === key ? "bg-blue-50 text-blue-700 font-medium" : "text-gray-600 hover:text-gray-900"}`}
                >
                  {label}
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={() => load()}
              className="p-2 rounded-lg border border-gray-200 bg-white text-gray-500 hover:text-gray-700"
              title="Aktualisieren"
              aria-label="Rückmeldungen aktualisieren"
            >
              <RefreshCw className={`h-4 w-4 ${refreshing ? "animate-spin" : ""}`} />
            </button>
          </div>
        </div>

        {notice && <div className="mb-4 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">{notice}</div>}

        {loading ? (
          <div className="flex items-center justify-center py-10 text-sm text-gray-500"><Loader2 className="h-4 w-4 animate-spin mr-2" />Lade Rückmeldungen…</div>
        ) : tab === "accepted" ? (
          !data || data.accepted.length === 0 ? (
            <EmptyState text="Keine offenen Zusagen" hint="Sobald jemand eine Anfrage annimmt, erscheint sie hier." />
          ) : (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 max-h-[640px] overflow-y-auto custom-scrollbar pr-1">
              {data.accepted.map((group) => {
                const isLocked = (item: InboxItem) => pending.has(itemKey(item)) || lockedSlots.has(slotKey(item));
                const confirmable = group.items.filter((item) => item.blockReason !== "staffed" && !isLocked(item));
                const groupBusy = group.items.some((item) => pending.has(itemKey(item)));
                return (
                  <div key={group.userId} className="rounded-xl border border-gray-200 bg-white">
                    <div className="flex items-center gap-3 px-4 py-3 border-b border-gray-100">
                      <div className="h-8 w-8 rounded-full bg-blue-50 text-blue-700 text-xs font-semibold flex items-center justify-center flex-shrink-0">{initials(group.name)}</div>
                      <div className="min-w-0 flex-1">
                        <p className="text-sm font-medium text-gray-900 truncate">{group.name}</p>
                        <p className="text-xs text-gray-500">
                          {group.items.length === 1 ? "1 Zusage" : `${group.items.length} Zusagen`} · {relativeTime(group.latestResponse)}
                        </p>
                      </div>
                      {(confirmable.length > 0 || groupBusy) && (
                        <button
                          type="button"
                          disabled={groupBusy || confirmable.length === 0}
                          onClick={() => act("confirm", confirmable.map((item) => ({ ...item, name: group.name })))}
                          className="inline-flex items-center gap-1.5 rounded-lg bg-green-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-green-700 disabled:opacity-60"
                        >
                          {groupBusy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <CheckCheck className="h-3.5 w-3.5" />}
                          {groupBusy ? "Bestätige…" : confirmable.length === group.items.length ? "Alle bestätigen" : `${confirmable.length} bestätigen`}
                        </button>
                      )}
                    </div>
                    <ul className="divide-y divide-gray-50">
                      {group.items.map((item) => {
                        const slot = formatSlot(item.start, item.end);
                        const busy = isLocked(item);
                        return (
                          <li key={item.invitationId} className={`flex items-center gap-3 px-4 py-2.5 transition-opacity ${busy ? "opacity-50" : ""}`}>
                            <div className="w-[84px] flex-shrink-0">
                              <p className="text-xs font-medium text-gray-900 whitespace-nowrap">{slot.day}</p>
                              <p className="text-[11px] text-gray-500 whitespace-nowrap tabular-nums">{slot.time}</p>
                            </div>
                            <div className="min-w-0 flex-1">
                              <p className="text-xs text-gray-700 truncate" title={item.market}>{item.market}</p>
                              <div className="flex flex-wrap gap-1 mt-0.5">
                                {item.kind === "buddy" && <Badge tone="blue">Buddy</Badge>}
                                {item.blockReason === "contested" && <Badge tone="amber">{item.competitors + 1} Zusagen</Badge>}
                                {item.blockReason === "staffed" && <Badge tone="gray">Schon besetzt</Badge>}
                              </div>
                            </div>
                            <div className="flex items-center gap-1 flex-shrink-0">
                              {item.blockReason !== "staffed" && (
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={() => act("confirm", [{ ...item, name: group.name }])}
                                  className="h-7 w-7 rounded-md border border-green-200 bg-green-50 text-green-700 hover:bg-green-100 flex items-center justify-center disabled:opacity-50"
                                  title="Bestätigen"
                                  aria-label={`${group.name} für ${slot.day} bestätigen`}
                                >
                                  <Check className="h-4 w-4" />
                                </button>
                              )}
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => act("decline", [item])}
                                className="h-7 w-7 rounded-md border border-gray-200 bg-white text-gray-500 hover:text-red-600 hover:border-red-200 flex items-center justify-center disabled:opacity-50"
                                title="Ablehnen"
                                aria-label={`${group.name} für ${slot.day} ablehnen`}
                              >
                                <X className="h-4 w-4" />
                              </button>
                            </div>
                          </li>
                        );
                      })}
                    </ul>
                  </div>
                );
              })}
            </div>
          )
        ) : !data || data.declined.length === 0 ? (
          <EmptyState text="Keine neuen Absagen" hint="Absagen mit Begründung erscheinen hier, bis du sie als gesehen markierst." />
        ) : (
          <div className="space-y-3">
            <div className="flex justify-end">
              <button
                type="button"
                onClick={() => act("dismiss", data.declined)}
                className="text-xs text-gray-500 hover:text-gray-800 inline-flex items-center gap-1"
              >
                <CheckCheck className="h-3.5 w-3.5" />
                Alle als gesehen markieren
              </button>
            </div>
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-3 max-h-[640px] overflow-y-auto custom-scrollbar pr-1">
              {data.declined.map((item) => {
                const slot = formatSlot(item.start, item.end);
                const busy = pending.has(itemKey(item));
                return (
                  <div key={item.invitationId} className={`rounded-xl border border-gray-200 bg-white px-4 py-3 transition-opacity ${busy ? "opacity-50" : ""}`}>
                    <div className="flex items-start gap-3">
                      <div className="h-8 w-8 rounded-full bg-red-50 text-red-600 text-xs font-semibold flex items-center justify-center flex-shrink-0">{initials(item.name)}</div>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2">
                          <p className="text-sm font-medium text-gray-900 truncate">{item.name}</p>
                          <span className="text-[11px] text-gray-400 flex-shrink-0">{relativeTime(item.respondedAt)}</span>
                        </div>
                        <p className="text-xs text-gray-600 truncate">{slot.day} · {slot.time} · {item.market}</p>
                        <p className="text-xs text-gray-500 mt-1 italic break-words">{item.reason ? `„${item.reason}“` : "Ohne Begründung"}</p>
                      </div>
                    </div>
                    <div className="flex justify-end gap-2 mt-2">
                      {!item.staffed && onFindReplacement && (
                        <button
                          type="button"
                          onClick={() => onFindReplacement(item.assignmentId)}
                          className="inline-flex items-center gap-1 rounded-md border border-gray-200 px-2.5 py-1 text-xs text-gray-700 hover:bg-gray-50"
                        >
                          <Sparkles className="h-3.5 w-3.5" />
                          Ersatz finden
                        </button>
                      )}
                      {item.staffed && <span className="text-[11px] text-green-700 self-center mr-auto">Inzwischen besetzt</span>}
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => act("dismiss", [item])}
                        className="inline-flex items-center gap-1 rounded-md border border-gray-200 px-2.5 py-1 text-xs text-gray-700 hover:bg-gray-50 disabled:opacity-50"
                      >
                        <Check className="h-3.5 w-3.5" />
                        Gesehen
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

function Badge({ tone, children }: { tone: "blue" | "amber" | "gray"; children: React.ReactNode }) {
  const tones = { blue: "bg-blue-50 text-blue-700", amber: "bg-amber-50 text-amber-700", gray: "bg-gray-100 text-gray-500" };
  return <span className={`text-[10px] px-1.5 py-0.5 rounded ${tones[tone]}`}>{children}</span>;
}

function EmptyState({ text, hint }: { text: string; hint: string }) {
  return (
    <div className="p-8 rounded-lg bg-gray-50 text-center border border-gray-200">
      <Inbox className="h-8 w-8 text-gray-300 mx-auto mb-3" />
      <p className="text-sm font-medium text-gray-600 mb-1">{text}</p>
      <p className="text-xs text-gray-400">{hint}</p>
    </div>
  );
}
