import { mkdir, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { QUESTIONS, score, type Question } from "@regula/evals";
import type { Answer, Answerer, AnswerSource } from "@regula/rag";
import { createAnswerer } from "../answerer";
import { closeDb } from "../db";
import { createEmbedder } from "../embedder";
import { logger } from "../logger";
import { findSources } from "./answer";
import { formatAnswer } from "./format";

/** US dollars per million tokens in and out, as of January 2027 */
const PRICES: Record<string, [number, number]> = {
  "claude-haiku-5-5": [0.1, 0.5],
  "claude-sonnet-5-6": [2, 10],
  "claude-opus-5-6": [4, 20],
};
const PARALLEL = 4;
const REPORT = resolve(__dirname, "../../../../artifacts/answers.md");

interface Case {
  question: Question;
  sources: AnswerSource[];
}

interface Outcome {
  verdict: string;
  seconds: number;
  /** Null if the request failed */
  answer: Answer | null;
}

async function mapParallel<T, R>(
  items: T[],
  fn: (item: T) => Promise<R>,
): Promise<R[]> {
  const results: R[] = [];
  let next = 0;
  const work = async () => {
    while (next < items.length) {
      const i = next++;
      results[i] = await fn(items[i]);
    }
  };
  await Promise.all(Array.from({ length: PARALLEL }, work));
  return results;
}

async function tryAnswer(
  answerer: Answerer,
  { question, sources }: Case,
): Promise<Outcome> {
  const start = Date.now();
  try {
    const answer = await answerer.answer(question.text, sources);
    const seconds = (Date.now() - start) / 1000;
    return { verdict: score(question, sources, answer), seconds, answer };
  } catch (error) {
    // One failure should not throw away answers that are already paid for
    logger.error("Answer failed", { model: answerer.model, error });
    return { verdict: "failed", seconds: 0, answer: null };
  }
}

function summarize(model: string, outcomes: Outcome[]): string {
  const counts = new Map<string, number>();
  for (const { verdict } of outcomes) {
    counts.set(verdict, (counts.get(verdict) ?? 0) + 1);
  }
  const answers = outcomes.flatMap((o) => o.answer ?? []);
  const sum = (key: "tokensIn" | "tokensOut") =>
    answers.reduce((total, answer) => total + answer[key], 0);
  const price = PRICES[model];
  const cost = price
    ? `$${((sum("tokensIn") * price[0] + sum("tokensOut") * price[1]) / 1e6).toFixed(3)}`
    : "unknown";
  const times = outcomes.map((o) => o.seconds).sort((a, b) => a - b);
  return [
    `${model}: ${[...counts].map(([v, n]) => `${v} ${n}`).join(", ")}`,
    `  cost ${cost}, tokens ${sum("tokensIn")} in and ${sum("tokensOut")} out, median ${times[times.length >> 1].toFixed(1)} s`,
  ].join("\n");
}

async function run(): Promise<void> {
  const models = process.argv.slice(2);
  if (models.length === 0) models.push(...Object.keys(PRICES));
  const answerers = models.map((model) => createAnswerer(model));

  // Every model gets the same sources
  const embedder = createEmbedder();
  const cases = await mapParallel(QUESTIONS, async (question) => {
    const { sources, notSearched } = await findSources(embedder, question.text);
    if (sources.length === 0 || notSearched > 0) {
      throw new Error("Run ingest and embed before the evaluation.");
    }
    return { question, sources };
  });

  const outcomes = await Promise.all(
    answerers.map((answerer) =>
      mapParallel(cases, (item) => tryAnswer(answerer, item)),
    ),
  );

  const summary = models.map((m, i) => summarize(m, outcomes[i])).join("\n");
  const details = cases.map(({ question, sources }, row) =>
    [
      `## ${question.text}`,
      question.source
        ? `Expected: ${[question.source.identifier, question.source.section, ...(question.facts ?? [])].filter(Boolean).join(", ") || "see the question"}`
        : "Expected: says that the regulations do not answer this",
      ...models.map((model, i) => {
        const { verdict, answer } = outcomes[i][row];
        return `### ${model}: ${verdict}\n\n${answer ? formatAnswer(answer, sources) : ""}`;
      }),
    ].join("\n\n"),
  );
  await mkdir(resolve(REPORT, ".."), { recursive: true });
  await writeFile(
    REPORT,
    `# Answers\n\n\`\`\`\n${summary}\n\`\`\`\n\n${details.join("\n\n")}\n`,
  );
  console.log(`${summary}\n\nRead the answers in ${REPORT}`);
  if (outcomes.flat().some((o) => !o.answer)) process.exitCode = 1;
}

run()
  .catch((error) => {
    logger.error("Evaluation failed", { error });
    process.exitCode = 1;
  })
  .finally(closeDb);
