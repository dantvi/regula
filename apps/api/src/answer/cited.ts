import type { Answer, AnswerPart, AnswerSource } from "@regula/rag";

/** An answer with only the sources it cites, in the order they are cited. */
export interface CitedAnswer {
  /** The source numbers are indexes in sources */
  parts: AnswerPart[];
  sources: AnswerSource[];
}

export function toCited(answer: Answer, sources: AnswerSource[]): CitedAnswer {
  const cited = [...new Set(answer.parts.flatMap((part) => part.sources))];
  return {
    parts: answer.parts.map((part) => ({
      text: part.text,
      sources: part.sources.map((index) => cited.indexOf(index)),
    })),
    sources: cited.map((index) => sources[index]),
  };
}
