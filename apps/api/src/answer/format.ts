import { sourceLabel, type Answer, type AnswerSource } from "@regula/rag";
import { toCited } from "./cited";

/**
 * Writes the answer with numbers such as [1] after what each source supports,
 * and a list of those sources. Only sources that the answer cites are listed.
 */
export function formatAnswer(answer: Answer, sources: AnswerSource[]): string {
  const cited = toCited(answer, sources);
  const text = cited.parts
    .map((part) => {
      if (part.sources.length === 0) return part.text;
      const marks = part.sources.map((index) => `[${index + 1}]`).join("");
      // Keeps the mark on the same line as the text
      const end = part.text.trimEnd();
      return `${end} ${marks}${part.text.slice(end.length)}`;
    })
    .join("")
    .trim();

  if (cited.sources.length === 0) return text;
  const list = cited.sources.map(
    (source, i) => `[${i + 1}] ${sourceLabel(source)}\n    ${source.url}`,
  );
  return `${text}\n\n${list.join("\n")}`;
}
