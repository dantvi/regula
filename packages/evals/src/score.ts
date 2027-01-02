import type { Answer, AnswerSource } from "@regula/rag";
import type { ExpectedSource, Question } from "./questions";

/**
 * - correct: cites the right section and contains the expected facts
 * - not_found: the search did not find the right section
 * - not_cited: the section was found, but the answer does not cite it
 * - missing_fact: an expected fact is not in the answer
 * - unusable: refused or cut off
 * - read: cannot be judged by a program, so read the answer
 *
 * "correct" is a minimum: an answer can contain the right number and still say
 * something wrong.
 */
export type Verdict =
  "correct" | "not_found" | "not_cited" | "missing_fact" | "unusable" | "read";

export function answerText(answer: Answer): string {
  return answer.parts.map((part) => part.text).join("");
}

export function matches(
  source: AnswerSource,
  expected: ExpectedSource,
): boolean {
  return (
    (!expected.identifier || source.identifier === expected.identifier) &&
    (!expected.section || source.section === expected.section) &&
    expected.content.test(source.content)
  );
}

export function score(
  question: Question,
  sources: AnswerSource[],
  answer: Answer,
): Verdict {
  const { source: expected, facts } = question;
  if (answer.status !== "complete") return "unusable";
  if (!expected) return "read";

  const right = sources.flatMap((s, i) => (matches(s, expected) ? [i] : []));
  if (right.length === 0) return "not_found";
  if (!answer.parts.some((p) => p.sources.some((i) => right.includes(i)))) {
    return "not_cited";
  }

  if (!facts) return "read";
  // "5 000" and "5000" are the same number
  const text = answerText(answer).replace(/(\d)\s(?=\d{3}(?!\d))/g, "$1");
  return facts.every((fact) => fact.test(text)) ? "correct" : "missing_fact";
}
