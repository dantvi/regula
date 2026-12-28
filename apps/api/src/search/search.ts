import type { SectionKind } from "@regula/ingestion";
import type { Embedder } from "@regula/rag";
import {
  and,
  asc,
  cosineDistance,
  eq,
  gt,
  isNull,
  lte,
  or,
  sql,
} from "drizzle-orm";
import { getDb } from "../db";
import { chunks, documents } from "../db/schema";

export interface SearchResult {
  identifier: string;
  title: string;
  /** "general_recommendation" is guidance, not a requirement */
  kind: SectionKind;
  chapter: string | null;
  heading: string | null;
  section: string | null;
  url: string;
  content: string;
  /** Cosine similarity, at most 1 */
  similarity: number;
}

export interface SearchOptions {
  limit?: number;
  /** Only regulations that apply on this ISO date. Defaults to today in Sweden. */
  date?: string;
}

function todayInSweden(): string {
  // This locale writes dates as YYYY-MM-DD
  return new Date().toLocaleDateString("sv-SE", {
    timeZone: "Europe/Stockholm",
  });
}

/** Finds the sections closest in meaning to the query. */
export async function searchChunks(
  embedder: Embedder,
  query: string,
  { limit = 8, date = todayInSweden() }: SearchOptions = {},
): Promise<SearchResult[]> {
  const { vectors } = await embedder.embed([query], "query");
  const distance = cosineDistance(chunks.embedding, vectors[0]);

  // Without an index this compares every chunk, which is exact and fast
  // enough for a few thousand
  return getDb()
    .select({
      identifier: documents.identifier,
      title: documents.title,
      kind: chunks.kind,
      chapter: chunks.chapter,
      heading: chunks.heading,
      section: chunks.section,
      url: chunks.url,
      content: chunks.content,
      similarity: sql<number>`1 - (${distance})`.mapWith(Number),
    })
    .from(chunks)
    .innerJoin(documents, eq(documents.id, chunks.documentId))
    .where(
      and(
        eq(chunks.embeddingModel, embedder.model),
        or(isNull(documents.effectiveFrom), lte(documents.effectiveFrom, date)),
        or(isNull(documents.repealedFrom), gt(documents.repealedFrom, date)),
      ),
    )
    .orderBy(asc(distance))
    .limit(limit);
}
