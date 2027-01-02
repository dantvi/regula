import assert from "node:assert/strict";
import { test } from "node:test";
import type { Answer, AnswerSource } from "@regula/rag";
import { formatAnswer } from "../src/answer/format";

const source = (section: string, binding = true): AnswerSource => ({
  identifier: "AFS 2099:1",
  title: "Testföreskrifter",
  binding,
  chapter: null,
  heading: null,
  section,
  url: `https://www.av.se/#${section[0]}`,
  content: "Text.",
});
const sources = [source("1 §"), source("2 §"), source("3 §", false)];
const answer = (parts: Answer["parts"]): Answer => ({
  parts,
  status: "complete",
  tokensIn: 1,
  tokensOut: 1,
});

test("numbers the sources in the order they are cited", () => {
  const text = formatAnswer(
    answer([
      { text: "Kort svar: ", sources: [] },
      { text: "det bör göras.\n\n", sources: [2] },
      { text: "Det är ett krav.", sources: [0, 2] },
    ]),
    sources,
  );
  assert.equal(
    text,
    `Kort svar: det bör göras. [1]

Det är ett krav. [2][1]

[1] AFS 2099:1, 3 § (allmänna råd)
    https://www.av.se/#3
[2] AFS 2099:1, 1 §
    https://www.av.se/#1`,
  );
});

test("an answer without sources has no list", () => {
  const text = formatAnswer(
    answer([{ text: "Det framgår inte.", sources: [] }]),
    sources,
  );
  assert.equal(text, "Det framgår inte.");
});
