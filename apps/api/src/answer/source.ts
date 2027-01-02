import type { AnswerSource } from "@regula/rag";
import type { SearchResult } from "../search/search";

export function toSource({
  kind,
  ...chunk
}: Omit<SearchResult, "similarity">): AnswerSource {
  return { ...chunk, binding: kind !== "general_recommendation" };
}
