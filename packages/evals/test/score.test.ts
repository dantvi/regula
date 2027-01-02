import assert from "node:assert/strict";
import { test } from "node:test";
import type { Answer, AnswerSource } from "@regula/rag";
import { QUESTIONS, score, type Question } from "../src";

const source = (content: string): AnswerSource => ({
  identifier: "AFS 2099:1",
  title: "Testföreskrifter",
  binding: true,
  chapter: null,
  heading: null,
  section: "Bilaga 1",
  url: "https://www.av.se/1/",
  content,
});
const sources = [source("Ämne: Aceton"), source("Ämne: Koldioxid")];

const answer = (
  text: string,
  cited: number[],
  status: Answer["status"] = "complete",
): Answer => ({
  parts: [
    { text: "Svar: ", sources: [] },
    { text, sources: cited },
  ],
  status,
  tokensIn: 1,
  tokensOut: 1,
});

const question: Question = {
  text: "Hur mycket koldioxid är tillåtet?",
  source: { identifier: "AFS 2099:1", content: /Koldioxid/ },
  facts: [/\b5000\b/],
};

test("a correct answer has the right source and the facts", () => {
  for (const text of ["5000 ppm", "5 000 ppm", "5\u00a0000 ppm"]) {
    assert.equal(score(question, sources, answer(text, [1])), "correct");
  }
});

test("says what is wrong with an answer", () => {
  const verdict = (a: Answer, s = sources) => score(question, s, a);
  assert.equal(verdict(answer("5000", [0]), [sources[0]]), "not_found");
  assert.equal(verdict(answer("5000", [0])), "not_cited");
  assert.equal(verdict(answer("250", [1])), "missing_fact");
  assert.equal(verdict(answer("15 000", [1])), "missing_fact");
  assert.equal(verdict(answer("5000", [1], "cut_off")), "unusable");
});

test("leaves what it cannot judge to a reader", () => {
  const { facts: _, ...noFacts } = question;
  assert.equal(score(noFacts, sources, answer("Lite", [1])), "read");
  assert.equal(score({ text: "Lön?" }, sources, answer("Vet ej", [])), "read");
});

test("no question is asked twice", () => {
  const texts = QUESTIONS.map((q) => q.text);
  assert.equal(new Set(texts).size, texts.length);
});
