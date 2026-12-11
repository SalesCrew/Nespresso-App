"use client";

// Tab-local cache of the last Einsatzplan snapshot, so the list renders
// instantly on revisit and refreshes in the background (same pattern as the
// Coke Spark planning cache). sessionStorage only: it disappears with the
// tab and is cleared on logout. Stored gzip-compressed when the browser
// supports it, so the full year fits the storage quota.

import type { InviteSummary } from "@/lib/einsatz/einsatzplanSnapshot";

export type EinsatzplanSnapshot = { assignments: any[]; invites: InviteSummary | null };

const KEY = "einsatzplan_snapshot_v1";
const MAX_AGE_MS = 12 * 60 * 60 * 1000;

type Envelope = { v: 1; at: number; snapshot: EinsatzplanSnapshot };
let memory: Envelope | null = null;

const fresh = (envelope: Envelope | null) => !!envelope && envelope.v === 1 && Date.now() - envelope.at < MAX_AGE_MS && Array.isArray(envelope.snapshot?.assignments);

async function gzip(text: string): Promise<string | null> {
  if (typeof CompressionStream === "undefined") return null;
  const stream = new Blob([text]).stream().pipeThrough(new CompressionStream("gzip"));
  const bytes = new Uint8Array(await new Response(stream).arrayBuffer());
  let binary = "";
  for (let index = 0; index < bytes.length; index += 0x8000) binary += String.fromCharCode(...bytes.subarray(index, index + 0x8000));
  return btoa(binary);
}

async function gunzip(base64: string): Promise<string> {
  const bytes = Uint8Array.from(atob(base64), (char) => char.charCodeAt(0));
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"));
  return new Response(stream).text();
}

export async function readEinsatzplanCache(): Promise<EinsatzplanSnapshot | null> {
  if (fresh(memory)) return memory!.snapshot;
  if (typeof window === "undefined") return null;
  try {
    const raw = window.sessionStorage.getItem(KEY);
    if (!raw) return null;
    const stored = JSON.parse(raw) as { v: 1; at: number; gz?: string; json?: string };
    const text = stored.gz ? await gunzip(stored.gz) : stored.json || "";
    const envelope: Envelope = { v: stored.v, at: stored.at, snapshot: JSON.parse(text) };
    if (!fresh(envelope)) {
      window.sessionStorage.removeItem(KEY);
      return null;
    }
    memory = envelope;
    return envelope.snapshot;
  } catch {
    try { window.sessionStorage.removeItem(KEY); } catch { /* noop */ }
    return null;
  }
}

export function writeEinsatzplanCache(snapshot: EinsatzplanSnapshot) {
  memory = { v: 1, at: Date.now(), snapshot };
  if (typeof window === "undefined") return;
  const at = memory.at;
  const text = JSON.stringify(snapshot);
  void (async () => {
    try {
      const gz = await gzip(text);
      window.sessionStorage.setItem(KEY, JSON.stringify(gz ? { v: 1, at, gz } : { v: 1, at, json: text }));
    } catch {
      // Quota or compression failure: the in-memory copy still serves this tab.
      try { window.sessionStorage.removeItem(KEY); } catch { /* noop */ }
    }
  })();
}

export function clearEinsatzplanCache() {
  memory = null;
  if (typeof window === "undefined") return;
  try { window.sessionStorage.removeItem(KEY); } catch { /* noop */ }
}
