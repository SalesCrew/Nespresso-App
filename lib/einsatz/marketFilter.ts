// "Market" filter of the admin Einsatzplan: one entry per market.
//
// The filter used to list every distinct location text of the Einsätze, so one
// store showed up several times ("… 5020 - Alpenstrasse" / "… Alpenstraße",
// "MediaMarkt SCS Water Plaza" / "… 2334 - SCS Water Plaza"). Einsätze linked
// to a market (matched_market_id) are now grouped by that market and shown
// with its name. Einsätze without a link whose location text is a market's
// name ("MediaMarkt SCS Water Plaza") count for that market; the rest are
// grouped by their location text, ignoring case, ß/ss and extra spaces.

export type MarketFilterItem = { market?: string | null; matched_market_id?: string | null };
export type MarketFilterOption = { key: string; label: string; count: number };

export function normalizeMarketText(text: string | null | undefined): string {
  return String(text || "")
    .normalize("NFC")
    .toLowerCase()
    .replace(/ß/g, "ss")
    .replace(/\s+/g, " ")
    .trim();
}

/** Normalized market name -> market id, for Einsätze named like a market but not linked. */
export function marketIdsByName(markets: { id?: string | null; name?: string | null }[]): Map<string, string> {
  const byName = new Map<string, string>();
  for (const market of markets) {
    const name = normalizeMarketText(market.name);
    if (market.id && name && !byName.has(name)) byName.set(name, String(market.id));
  }
  return byName;
}

/** Filter key of an Einsatz: "m:<market id>" for its market, else "t:<normalized text>", "" without either. */
export function marketFilterKey(item: MarketFilterItem, marketIdByName?: Map<string, string>): string {
  if (item.matched_market_id) return `m:${item.matched_market_id}`;
  const text = normalizeMarketText(item.market);
  if (!text) return "";
  const named = marketIdByName?.get(text);
  return named ? `m:${named}` : `t:${text}`;
}

/**
 * One option per market. Linked markets are labelled with their name (falling
 * back to the most frequent location text while the market list is loading),
 * unlinked groups with their most frequent spelling.
 */
export function buildMarketFilterOptions(
  items: MarketFilterItem[],
  marketName: (id: string) => string | null | undefined,
  marketIdByName?: Map<string, string>,
): MarketFilterOption[] {
  const groups = new Map<string, { count: number; id: string | null; spellings: Map<string, number> }>();
  for (const item of items) {
    const key = marketFilterKey(item, marketIdByName);
    if (!key) continue;
    let group = groups.get(key);
    if (!group) {
      group = { count: 0, id: key.startsWith("m:") ? key.slice(2) : null, spellings: new Map() };
      groups.set(key, group);
    }
    group.count += 1;
    const spelling = String(item.market || "").replace(/\s+/g, " ").trim();
    if (spelling) group.spellings.set(spelling, (group.spellings.get(spelling) || 0) + 1);
  }

  const options: MarketFilterOption[] = [];
  for (const [key, group] of groups) {
    let common = "";
    let best = -1;
    for (const [spelling, n] of group.spellings) {
      if (n > best || (n === best && spelling.localeCompare(common, "de") < 0)) {
        common = spelling;
        best = n;
      }
    }
    const name = group.id ? String(marketName(group.id) || "").trim() : "";
    options.push({ key, label: name || common || key, count: group.count });
  }
  return options.sort((a, b) => a.label.localeCompare(b.label, "de", { sensitivity: "base" }) || a.key.localeCompare(b.key));
}
