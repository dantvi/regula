import { FOLLOW_UPS, matches, type FollowUp } from "@regula/evals";
import { createRewriter } from "../answerer";
import { closeDb } from "../db";
import { createEmbedder } from "../embedder";
import { logger } from "../logger";
import { searchChunks } from "../search/search";
import { toSource } from "./source";

/** Rewriting gives different results each time, so it is measured repeatedly */
const ROUNDS = 3;

const embedder = createEmbedder();
const rewriter = createRewriter();

/** Where the right section is in the search results, or null if it is not */
async function rank(query: string, { source }: FollowUp) {
  const { results, notSearched } = await searchChunks(embedder, query);
  if (notSearched > 0) throw new Error("Run embed before the evaluation.");
  const index = results.findIndex((r) => matches(toSource(r), source));
  return index === -1 ? null : index + 1;
}

async function measure(followUp: FollowUp) {
  const { question, history } = followUp;
  const rewrites = await Promise.all(
    Array.from({ length: ROUNDS }, async () => {
      const start = Date.now();
      const rewritten = await rewriter.rewrite(question, history);
      const ms = Date.now() - start;
      return {
        ...rewritten,
        ms,
        rank: await rank(rewritten.question, followUp),
      };
    }),
  );
  return {
    followUp,
    rewrites,
    asIs: await rank(question, followUp),
    joined: await rank(`${history.at(-1)!.question} ${question}`, followUp),
  };
}

function summarize(name: string, ranks: (number | null)[]): string {
  const found = ranks.filter((r) => r !== null);
  const first = found.filter((r) => r === 1);
  return `${name}: found ${found.length} of ${ranks.length}, first ${first.length}`;
}

async function run(): Promise<void> {
  const rows = [];
  for (let i = 0; i < FOLLOW_UPS.length; i += 3) {
    rows.push(...(await Promise.all(FOLLOW_UPS.slice(i, i + 3).map(measure))));
  }

  for (const { followUp, rewrites, asIs, joined } of rows) {
    console.log(`\n${followUp.question}`);
    console.log(
      `  as it is ${asIs ?? "-"}, after the last question ${joined ?? "-"}`,
    );
    for (const r of rewrites) {
      console.log(`  rewritten ${r.rank ?? "-"}: ${r.question}`);
    }
  }
  const rewrites = rows.flatMap((r) => r.rewrites);
  const times = rewrites.map((r) => r.ms).sort((a, b) => a - b);
  const sum = (key: "tokensIn" | "tokensOut") =>
    rewrites.reduce((total, r) => total + r[key], 0);
  console.log(
    [
      "",
      summarize(
        "As it is",
        rows.map((r) => r.asIs),
      ),
      summarize(
        "After the last question",
        rows.map((r) => r.joined),
      ),
      summarize(
        `Rewritten, ${ROUNDS} rounds`,
        rewrites.map((r) => r.rank),
      ),
      `Rewriting: median ${times[times.length >> 1]} ms, slowest ${times.at(-1)} ms, ${sum("tokensIn")} tokens in and ${sum("tokensOut")} out, ${rewrites.filter((r) => !r.succeeded).length} failed`,
    ].join("\n"),
  );
}

run()
  .catch((error) => {
    logger.error("Evaluation failed", { error });
    process.exitCode = 1;
  })
  .finally(closeDb);
