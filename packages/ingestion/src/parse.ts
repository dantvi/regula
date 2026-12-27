import { load } from "cheerio";
import type { Element } from "domhandler";
import { blockLines, headingText, splitLines, type Line } from "./text";

export type SectionKind =
  | "preamble"
  | "provision"
  /** "Allmänna råd": guidance that is not binding */
  | "general_recommendation"
  | "transitional"
  | "appendix";

export interface RegulationSection {
  kind: SectionKind;
  /** Such as "2 kap. Buller" */
  chapter: string | null;
  /** All headings above the text except the chapter, joined with " > " */
  heading: string | null;
  /** Such as "6 §" or "Bilaga 1" */
  section: string | null;
  /** Link to this place on the web page */
  url: string;
  content: string;
}

export interface Regulation {
  /** Such as "AFS 2023:10" */
  identifier: string;
  title: string;
  url: string;
  /** The latest amendment included in the text, if any */
  amendedThrough: string | null;
  /** ISO dates */
  effectiveFrom: string | null;
  repealedFrom: string | null;
  sections: RegulationSection[];
}

export const MAX_SECTION_LENGTH = 4000;

const MONTHS =
  "januari februari mars april maj juni juli augusti september oktober november december".split(
    " ",
  );

function plain(text: string): string {
  return text.replace(/[\s\u00a0]+/g, " ").trim();
}

function parseEffectiveDate(text: string): string | null {
  const match = /träder i kraft den (\d{1,2}) ([a-zå]+) (\d{4})/i.exec(text);
  const month = match ? MONTHS.indexOf(match[2].toLowerCase()) + 1 : 0;
  if (!match || month === 0) return null;
  return `${match[3]}-${String(month).padStart(2, "0")}-${match[1].padStart(2, "0")}`;
}

/** Finds the regulations in force on the listing page. */
export function parseRegulationList(html: string, pageUrl: string): string[] {
  const $ = load(html);
  const heading = $("h2").filter((_, el) =>
    plain($(el).text()).startsWith("Gällande grundföreskrifter"),
  );
  // Everything between this heading and the next one, at any depth
  const urls = new Set<string>();
  let inside = false;
  $("h2, a[href]").each((_, el) => {
    if (el.tagName === "h2") inside = el === heading[0];
    else if (inside && /AFS \d{4}:\d+/.test(plain($(el).text()))) {
      urls.add(new URL($(el).attr("href")!, pageUrl).toString());
    }
  });
  if (urls.size === 0) throw new Error("Found no regulations in the list");
  return [...urls];
}

export function parseRegulation(html: string, url: string): Regulation {
  const $ = load(html);
  const title = $("h1")
    .map((_, el) => plain($(el).text()))
    .get()
    .find((text) => /\(AFS \d{4}:\d+\)/.test(text));
  const identifier = title && /AFS \d{4}:\d+/.exec(title)?.[0];
  const root = $(".provision .document .root");
  if (!title || !identifier || root.length !== 1) {
    throw new Error(`${url} does not look like a regulation`);
  }

  const sections: RegulationSection[] = [];
  let headings: { level: number; text: string; anchor?: string }[] = [];
  let section: string | null = null;
  let sectionAnchor: string | undefined;
  let kind: SectionKind = "preamble";
  let lines: Line[] = [];

  const add = (addKind: SectionKind, addLines: Line[]) => {
    const chapter = headings.find((h) => /^\d+\s*[a-z]? kap\b/i.test(h.text));
    const headingPath = headings
      .filter((h) => h !== chapter)
      .map((h) => h.text)
      .join(" > ");
    const anchor =
      sectionAnchor ?? [...headings].reverse().find((h) => h.anchor)?.anchor;
    for (const content of splitLines(addLines, MAX_SECTION_LENGTH)) {
      sections.push({
        kind: addKind,
        chapter: chapter?.text ?? null,
        heading: headingPath || null,
        section,
        url: anchor ? `${url}#${encodeURIComponent(anchor)}` : url,
        content,
      });
    }
  };
  const flush = () => {
    add(kind, lines);
    lines = [];
  };

  const walk = (part: Element | undefined, partKind: SectionKind) => {
    if (!part) return;
    kind = partKind;
    headings = [];
    section = null;
    sectionAnchor = undefined;
    for (const el of $(part).children().toArray()) {
      const level = /^h(\d)$/.exec(el.tagName)?.[1];
      if (level) {
        flush();
        const text = headingText($, el);
        headings = headings.filter((h) => h.level < Number(level));
        headings.push({ level: Number(level), text, anchor: $(el).attr("id") });
        if (partKind === "appendix") {
          sectionAnchor = undefined;
          if (level === "2") {
            section = /^Bilaga \d+[a-z]?\b/.exec(text)?.[0] ?? text;
          }
        } else if (/ kap\b/.test(text) || level === "2") {
          // Under lower headings, text without a new § continues the last one
          section = null;
          sectionAnchor = undefined;
        }
      } else if ($(el).hasClass("section-sign")) {
        flush();
        section = plain($(el).text());
        sectionAnchor = $(el).attr("id");
      } else if ($(el).hasClass("general-recommendation")) {
        // The § can continue after its advice, so its lines are kept
        const advice = $(el).clone();
        advice.children(".h2").first().remove();
        flush();
        add("general_recommendation", blockLines(advice[0]));
      } else if (!$(el).hasClass("provisioncmsurl")) {
        lines.push(...blockLines({ children: [el] } as unknown as Element));
      }
    }
    flush();
  };

  walk(root.children(".preamble")[0], "preamble");
  walk(root.children(".rules")[0], "provision");
  walk(root.children(".transitionalregulations")[0], "transitional");
  walk(root.children(".appendices")[0], "appendix");

  // If the page changes shape, fail instead of storing half a regulation
  const expected = root.find(".rules > .section-sign").length;
  const found = new Set(
    sections.filter((s) => s.kind === "provision").map((s) => s.url),
  );
  const missing = root
    .find(".rules > .section-sign")
    .toArray()
    .filter((el) => !found.has(`${url}#${encodeURIComponent(el.attribs.id)}`));
  if (expected === 0 || missing.length > 0) {
    throw new Error(
      `${identifier}: ${missing.length} of ${expected} sections have no text`,
    );
  }

  const info = $("body").clone();
  info.find("script, style, .document").remove();
  const infoText = plain(info.text());
  return {
    identifier,
    title,
    url,
    amendedThrough:
      /införda till och med (AFS \d{4}:\d+)/i.exec(infoText)?.[1] ?? null,
    effectiveFrom: parseEffectiveDate(
      plain(root.children(".transitionalregulations").text()),
    ),
    repealedFrom:
      /upphävs dessa föreskrifter från och med (\d{4}-\d{2}-\d{2})/i.exec(
        infoText,
      )?.[1] ?? null,
    sections,
  };
}
