import { closeDb } from "../db";
import { createEmbedder } from "../embedder";
import { logger } from "../logger";
import { embedChunks } from "./embed";

async function run(): Promise<void> {
  const embedder = createEmbedder();
  const result = await embedChunks(embedder, ({ embedded, tokens }) =>
    logger.info("Embedding chunks", { embedded, tokens }),
  );
  logger.info("Embedding finished", { model: embedder.model, ...result });
}

run()
  .catch((error) => {
    logger.error("Embedding failed", { error });
    process.exitCode = 1;
  })
  .finally(closeDb);
