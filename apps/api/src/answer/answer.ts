import type {
  Answer,
  Answerer,
  AnswerOptions,
  AnswerSource,
  Embedder,
} from "@regula/rag";
import { searchChunks } from "../search/search";
import { explainLimitValues } from "./limit-values";
import { toSource } from "./source";

export interface Sources {
  sources: AnswerSource[];
  /** Chunks that could not be searched. See SearchResponse. */
  notSearched: number;
}

export async function findSources(
  embedder: Embedder,
  question: string,
): Promise<Sources> {
  const { results, notSearched } = await searchChunks(embedder, question);
  const found = results.map(({ similarity: _, ...chunk }) => toSource(chunk));
  const explanations = await explainLimitValues(found);
  return { sources: [...found, ...explanations], notSearched };
}

/**
 * Answers a question from the regulations. The answer is null if the search
 * found nothing, since the model would then have nothing to go on. Set searchFor
 * when the question is not complete by itself.
 */
export async function answerQuestion(
  embedder: Embedder,
  answerer: Answerer,
  question: string,
  {
    searchFor = question,
    ...options
  }: AnswerOptions & { searchFor?: string } = {},
): Promise<Sources & { answer: Answer | null }> {
  const found = await findSources(embedder, searchFor);
  const answer =
    found.sources.length > 0
      ? await answerer.answer(question, found.sources, options)
      : null;
  return { ...found, answer };
}
