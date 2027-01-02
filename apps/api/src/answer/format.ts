import { sourceLabel, type Answer, type AnswerSource } from "@regula/rag";

/**
 * Writes the answer with numbers such as [1] after what each source supports,
 * and a list of those sources. Only sources that the answer cites are listed.
 */
export function formatAnswer(answer: Answer, sources: AnswerSource[]): string {
  const cited: number[] = [];
  const text = answer.parts
    .map((part) => {
      const marks = part.sources.map((index) => {
        if (!cited.includes(index)) cited.push(index);
        return `[${cited.indexOf(index) + 1}]`;
      });
      if (marks.length === 0) return part.text;
      // Keeps the mark on the same line as the text
      const end = part.text.trimEnd();
      return `${end} ${marks.join("")}${part.text.slice(end.length)}`;
    })
    .join("")
    .trim();

  if (cited.length === 0) return text;
  const list = cited.map(
    (index, i) =>
      `[${i + 1}] ${sourceLabel(sources[index])}\n    ${sources[index].url}`,
  );
  return `${text}\n\n${list.join("\n")}`;
}
