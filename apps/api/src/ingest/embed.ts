import { embeddingText, type Embedder } from "@regula/rag";
import { asc, eq, isNull, ne, or } from "drizzle-orm";
import { getDb } from "../db";
import { chunks, documents } from "../db/schema";

// At most about 4,000 characters each, so far below the API's request limits
const BATCH_SIZE = 64;

export interface EmbedProgress {
  embedded: number;
  tokens: number;
}

/**
 * Embeds every chunk that has no vector from the embedder's model. Each batch
 * is saved at once, so an interrupted run continues where it stopped.
 */
export async function embedChunks(
  embedder: Embedder,
  onProgress: (progress: EmbedProgress) => void = () => {},
): Promise<EmbedProgress> {
  const db = getDb();
  const progress: EmbedProgress = { embedded: 0, tokens: 0 };

  const pending = await db
    .select({
      id: chunks.id,
      title: documents.title,
      chapter: chunks.chapter,
      heading: chunks.heading,
      section: chunks.section,
      content: chunks.content,
    })
    .from(chunks)
    .innerJoin(documents, eq(documents.id, chunks.documentId))
    .where(
      or(
        isNull(chunks.embeddingModel),
        ne(chunks.embeddingModel, embedder.model),
      ),
    )
    .orderBy(asc(documents.identifier), asc(chunks.position));

  for (let i = 0; i < pending.length; i += BATCH_SIZE) {
    const batch = pending.slice(i, i + BATCH_SIZE);
    const { vectors, tokens } = await embedder.embed(
      batch.map(embeddingText),
      "document",
    );
    await db.transaction(async (tx) => {
      for (const [j, { id }] of batch.entries()) {
        await tx
          .update(chunks)
          .set({ embedding: vectors[j], embeddingModel: embedder.model })
          .where(eq(chunks.id, id));
      }
    });
    progress.embedded += batch.length;
    progress.tokens += tokens;
    onProgress({ ...progress });
  }
  return progress;
}
