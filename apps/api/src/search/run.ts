import { closeDb } from "../db";
import { createEmbedder } from "../embedder";
import { logger } from "../logger";
import { searchChunks } from "./search";

async function run(): Promise<void> {
  const query = process.argv.slice(2).join(" ").trim();
  if (!query) throw new Error('Usage: search "your question"');

  const { results, notSearched } = await searchChunks(createEmbedder(), query);
  if (results.length === 0) {
    console.log("No results. Have you run ingest and embed?");
  }
  for (const r of results) {
    const place = [r.identifier, r.chapter, r.section].filter(Boolean);
    const advice = r.kind === "general_recommendation" ? " (allmänna råd)" : "";
    console.log(`\n${r.similarity.toFixed(3)}  ${place.join(", ")}${advice}`);
    console.log(`       ${r.content.replace(/\s+/g, " ").slice(0, 200)}`);
    console.log(`       ${r.url}`);
  }
  if (notSearched > 0) {
    logger.warn(
      "Some chunks have no vector and were not searched. Run embed.",
      {
        not_searched: notSearched,
      },
    );
  }
}

run()
  .catch((error) => {
    logger.error("Search failed", { error });
    process.exitCode = 1;
  })
  .finally(closeDb);
