import { createAnswerer } from "../answerer";
import { closeDb } from "../db";
import { createEmbedder } from "../embedder";
import { logger } from "../logger";
import { answerQuestion } from "./answer";
import { formatAnswer } from "./format";

async function run(): Promise<void> {
  const question = process.argv.slice(2).join(" ").trim();
  if (!question) throw new Error('Usage: ask "your question"');

  const answerer = createAnswerer();
  const { answer, sources, notSearched } = await answerQuestion(
    createEmbedder(),
    answerer,
    question,
  );
  if (!answer) {
    console.log("No sections to answer from. Have you run ingest and embed?");
  } else if (answer.status !== "complete") {
    throw new Error(`No usable answer: ${answer.status}`);
  } else {
    console.log(`\n${formatAnswer(answer, sources)}\n`);
    if (answer.parts.every((part) => part.sources.length === 0)) {
      console.log("The answer has no sources in the regulations.\n");
    }
    console.log(
      `AI-generated from excerpts, not legal advice. ${answerer.model}, ${answer.tokensIn} tokens in, ${answer.tokensOut} out.`,
    );
  }
  if (notSearched > 0) {
    logger.warn(
      "Some chunks have no vector and were not searched. Run embed.",
      { not_searched: notSearched },
    );
  }
}

run()
  .catch((error) => {
    logger.error("Answering failed", { error });
    process.exitCode = 1;
  })
  .finally(closeDb);
