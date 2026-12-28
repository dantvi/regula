/** Turns texts into vectors. Implement this to use another model. */
export interface Embedder {
  /** Stored with each vector: vectors from different models cannot be compared */
  readonly model: string;
  /**
   * Returns one vector per text, in the same order. Some models treat stored
   * documents and search queries differently, so say which it is.
   */
  embed(
    texts: string[],
    purpose: "document" | "query",
  ): Promise<EmbeddingResult>;
}

export interface EmbeddingResult {
  vectors: number[][];
  tokens: number;
}

/** The size of the vector column in the database */
export const EMBEDDING_DIMENSIONS = 1536;

export interface EmbeddingSource {
  title: string;
  chapter: string | null;
  heading: string | null;
  section: string | null;
  content: string;
}

/**
 * The text to embed for a section. A section often leaves out its subject,
 * such as "The employer shall...", so its headings are included.
 */
export function embeddingText(source: EmbeddingSource): string {
  const { title, chapter, heading, section, content } = source;
  return [title, chapter, heading, section, content]
    .filter((part) => part)
    .join("\n");
}
