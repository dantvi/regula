import type { SectionKind } from "@regula/ingestion";
import type { Embedder } from "@regula/rag";
import {
  and,
  asc,
  count,
  cosineDistance,
  eq,
  gt,
  isNull,
  lte,
  ne,
  or,
  sql,
} from "drizzle-orm";
import { getDb } from "../db";
import { chunks, documents } from "../db/schema";
import { findLinked } from "./linked";

/** How many of the closest sections to look for links between */
const LINK_RANGE = 30;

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

export interface SearchResponse {
  results: SearchResult[];
  /**
   * Chunks that apply on the date but could not be searched, since they have no
   * vector from this model. If there are any, the results may be incomplete.
   */
  notSearched: number;
}

export interface SearchOptions {
  /** Linked sections can come in addition. See findLinked. */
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

/**
 * Finds the sections closest in meaning to the query, followed by sections that
 * are linked through an appendix.
 */
export async function searchChunks(
  embedder: Embedder,
  query: string,
  { limit = 8, date = todayInSweden() }: SearchOptions = {},
): Promise<SearchResponse> {
  const { vectors } = await embedder.embed([query], "query");
  const distance = cosineDistance(chunks.embedding, vectors[0]);

  const applies = and(
    or(isNull(documents.effectiveFrom), lte(documents.effectiveFrom, date)),
    or(isNull(documents.repealedFrom), gt(documents.repealedFrom, date)),
  );

  // Without an index this compares every chunk, which is exact and fast
  // enough for a few thousand
  const closest = await getDb()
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
    .where(and(eq(chunks.embeddingModel, embedder.model), applies))
    .orderBy(asc(distance))
    .limit(Math.max(limit, LINK_RANGE));
  const results = [...closest.slice(0, limit), ...findLinked(closest, limit)];

  const [missing] = await getDb()
    .select({ count: count() })
    .from(chunks)
    .innerJoin(documents, eq(documents.id, chunks.documentId))
    .where(
      and(
        or(
          isNull(chunks.embeddingModel),
          ne(chunks.embeddingModel, embedder.model),
        ),
        applies,
      ),
    );
  return { results, notSearched: missing.count };
}
