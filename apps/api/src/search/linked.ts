import type { SearchResult } from "./search";

const MAX_LINKS = 3;

/** The appendices that a section refers to, such as "bilaga 12". */
function readAppendices(content: string): string[] {
  // "bilaga 3 till ... (AFS 2023:12)" is in another regulation
  return [...content.matchAll(/\bbilaga (\d+)\b(?! till )/gi)].map(
    ([, number]) => `Bilaga ${number}`,
  );
}

/**
 * Finds sections to add to the first results, because they and an appendix they
 * refer to are both fairly close to the query. A rule can be about "a device in
 * appendix 12" without naming any, so neither part says enough by itself: the
 * rule has the fee for a crane without inspection, the appendix has the cranes.
 *
 * @param closest The sections closest to the query, in order
 * @param limit How many of them are already in the results
 */
export function findLinked(
  closest: SearchResult[],
  limit: number,
): SearchResult[] {
  const included = new Set(closest.slice(0, limit));
  const linked: SearchResult[] = [];
  let links = 0;
  for (const rule of closest) {
    if (rule.section?.startsWith("Bilaga")) continue;
    for (const section of new Set(readAppendices(rule.content))) {
      const isPart = (r: SearchResult) =>
        r.identifier === rule.identifier && r.section === section;
      // The closest part, unless another part is already included
      const appendix = [...included].find(isPart) ?? closest.find(isPart);
      if (!appendix) continue;
      const missing = [rule, appendix].filter((r) => !included.has(r));
      if (missing.length === 0) continue;
      for (const r of missing) included.add(r);
      linked.push(...missing);
      if (++links === MAX_LINKS) return linked;
    }
  }
  return linked;
}
