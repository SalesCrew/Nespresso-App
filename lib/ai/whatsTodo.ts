// "Was gibts zu tun?" on the admin dashboard: facts are counted in code; the
// fast model only phrases and prioritises them. Only aggregated numbers are
// sent, never names.

export type TodoFacts = {
  heute: string;
  offene_einsaetze_bis_monatsende: number;
  offene_einsaetze_diese_woche: number;
  zusagen_warten_auf_bestaetigung: number;
  neue_absagen: number;
  offene_krankenstand_anfragen: number;
  offene_notfall_anfragen: number;
  promotoren_ohne_dienstvertrag: number;
  neue_bewerbungen: number;
};

export function buildTodoFacts(input: {
  openMonth: number;
  openWeek: number;
  waitingAccepted: number;
  newDeclines: number;
  sickRequests: number;
  emergencyRequests: number;
  missingContracts: number;
  newApplications: number;
}, now = new Date()): TodoFacts {
  return {
    heute: new Intl.DateTimeFormat("de-AT", { timeZone: "Europe/Vienna", weekday: "long", day: "numeric", month: "long" }).format(now),
    offene_einsaetze_bis_monatsende: input.openMonth,
    offene_einsaetze_diese_woche: input.openWeek,
    zusagen_warten_auf_bestaetigung: input.waitingAccepted,
    neue_absagen: input.newDeclines,
    offene_krankenstand_anfragen: input.sickRequests,
    offene_notfall_anfragen: input.emergencyRequests,
    promotoren_ohne_dienstvertrag: input.missingContracts,
    neue_bewerbungen: input.newApplications,
  };
}

export function deterministicTodoText(facts: TodoFacts, missingContractNames: string[] = []) {
  const bullets: string[] = [];
  bullets.push(facts.offene_einsaetze_bis_monatsende || facts.offene_einsaetze_diese_woche
    ? `Bis Ende des Monats sind noch ${facts.offene_einsaetze_bis_monatsende} Einsätze offen. ${facts.offene_einsaetze_diese_woche ? `Diese Woche sind noch ${facts.offene_einsaetze_diese_woche} Termine offen.` : "Diese Woche ist alles besetzt."}`
    : "Die Einsatzplanung für diese Woche und den restlichen Monat ist vollständig besetzt.");
  bullets.push(`${facts.zusagen_warten_auf_bestaetigung} angenommene Einsatz-Anfrage(n) warten auf deine Bestätigung.`);
  if (facts.neue_absagen) bullets.push(`${facts.neue_absagen} neue Absage(n) auf Anfragen, schau sie dir unter „Rückmeldungen“ an.`);
  bullets.push(`${facts.offene_krankenstand_anfragen} Krankenstand- und ${facts.offene_notfall_anfragen} Notfallanfrage(n) sind offen.`);
  bullets.push(missingContractNames.length
    ? `${missingContractNames.join(", ")} ${missingContractNames.length === 1 ? "hat" : "haben"} noch keinen aktiven Dienstvertrag hinterlegt.`
    : "Alle Promotor:innen haben einen aktiven Dienstvertrag hinterlegt.");
  bullets.push(`${facts.neue_bewerbungen} neue Bewerbung(en) warten auf Prüfung.`);
  return `Hallo! Die wichtigsten To-Dos gerade sind:\n\n${bullets.map((item) => `• ${item}`).join("\n\n")}`;
}

export const TODO_SYSTEM_PROMPT = [
  "Du bist Eddie, der Assistent im Admin-Dashboard einer Promotion-Agentur (Einsatzplanung von Promotor:innen).",
  "Du bekommst gezählte Fakten als JSON. Schreib daraus eine kurze, freundliche To-do-Übersicht auf Deutsch in der Du-Form.",
  "Beginne mit „Hallo!“ und einem kurzen Satz, dann 3 bis 5 Punkte, jeder beginnt mit „• “ und steht in einer eigenen Zeile mit Leerzeile dazwischen.",
  "Das Dringendste zuerst (z. B. Notfälle, Einsätze diese Woche, wartende Zusagen). Punkte mit 0 weglassen, außer alles ist erledigt.",
  "Verwende nur Zahlen aus den Fakten, erfinde nichts, nenne keine Namen.",
  'Antworte nur mit JSON: {"text":"…"}.',
].join(" ");

// Accepts the model text only if every number in it comes from the facts.
export function validateTodoText(text: unknown, facts: TodoFacts): string | null {
  if (typeof text !== "string") return null;
  const clean = text.replace(/\r/g, "").trim();
  if (clean.length < 20 || clean.length > 1500) return null;
  const allowed = new Set(Object.values(facts).filter((value) => typeof value === "number").map(String));
  for (const match of facts.heute.match(/\d+/g) || []) allowed.add(match);
  const numbers = clean.match(/\d+/g) || [];
  if (numbers.some((value) => !allowed.has(String(Number(value))))) return null;
  return clean;
}
