import { fetchPage } from "./fetch";
import { parseRegulation, parseRegulationList, type Regulation } from "./parse";

export { parseRegulation, parseRegulationList } from "./parse";
export type { Regulation, RegulationSection, SectionKind } from "./parse";

export const REGULATIONS_URL =
  "https://www.av.se/arbetsmiljoarbete-och-inspektioner/publikationer/foreskrifter/";

/** Returns the page of every AFS regulation in force. */
export async function listRegulations(): Promise<string[]> {
  return parseRegulationList(await fetchPage(REGULATIONS_URL), REGULATIONS_URL);
}

export async function fetchRegulation(url: string): Promise<Regulation> {
  return parseRegulation(await fetchPage(url), url);
}
