import type { AnswerSource } from "@regula/rag";
import { and, asc, eq, or, sql } from "drizzle-orm";
import { getDb } from "../db";
import { chunks, documents } from "../db/schema";
import { toSource } from "./source";

const LIST = "> Gränsvärdeslistan";
const CODES = "> Anmärkningar";
const NOTES = "> Noter till gränsvärdeslistan";
const TERMS = ["Nivågränsvärde", "Korttidsgränsvärde"];

/** The values after a column name, such as ["C", "V"] for "Anm: C, V". */
function readColumn(rows: AnswerSource[], name: string): Set<string> {
  return new Set(
    rows.flatMap(({ content }) => {
      const line = content.split("\n").find((l) => l.startsWith(`${name}: `));
      return line ? line.slice(name.length + 2).split(/,\s*/) : [];
    }),
  );
}

/**
 * Explains the codes and notes of substances in the list of limit values. They
 * can change the answer: V, for example, means that a limit is not binding. The
 * list only refers to them, so a search for a substance does not find them.
 */
export async function explainLimitValues(
  sources: AnswerSource[],
): Promise<AnswerSource[]> {
  const rows = sources.filter((source) => source.heading?.endsWith(LIST));
  if (rows.length === 0) return [];

  const codes = readColumn(rows, "Anm");
  if (codes.delete("L")) codes.add("SL"); // "SH,L" is short for SH and SL
  const notes = readColumn(rows, "Noter");

  const startsWith = (text: string) =>
    sql`starts_with(${chunks.content}, ${`${text}\n`})`;
  const endsWith = (text: string) =>
    sql`right(${chunks.heading}, ${text.length}) = ${text}`;
  const found = await getDb()
    .select({
      identifier: documents.identifier,
      title: documents.title,
      kind: chunks.kind,
      chapter: chunks.chapter,
      heading: chunks.heading,
      section: chunks.section,
      url: chunks.url,
      content: chunks.content,
    })
    .from(chunks)
    .innerJoin(documents, eq(documents.id, chunks.documentId))
    .where(
      and(
        eq(documents.identifier, rows[0].identifier),
        or(
          ...TERMS.map((term) => startsWith(`Begrepp: ${term}`)),
          and(
            endsWith(CODES),
            or(
              sql`false`,
              ...[...codes].map((code) => startsWith(`Förkortning: ${code}`)),
            ),
          ),
          endsWith(NOTES),
        ),
      ),
    )
    .orderBy(asc(chunks.position));

  return found
    .filter((chunk) => !sources.some((s) => s.content === chunk.content))
    .map((chunk) => {
      const source = toSource(chunk);
      if (!chunk.heading?.endsWith(NOTES)) return source;
      // Only the notes that the substances refer to
      const content = chunk.content
        .split(/\n(?=\d+\. )/)
        .filter((note) => notes.has(/^\d+(?=\. )/.exec(note)?.[0] ?? ""))
        .join("\n");
      return { ...source, content };
    })
    .filter((source) => source.content);
}
