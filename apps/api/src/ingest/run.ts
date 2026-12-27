import { fetchRegulation, listRegulations } from "@regula/ingestion";
import { closeDb, getDb } from "../db";
import { documents } from "../db/schema";
import { logger } from "../logger";
import { storeRegulation } from "./store";

const DELAY_MS = 1000; // Go easy on the site

async function run(): Promise<void> {
  const urls = await listRegulations();
  logger.info("Found regulations", { count: urls.length });

  let failed = 0;
  for (const url of urls) {
    await new Promise((resolve) => setTimeout(resolve, DELAY_MS));
    try {
      const regulation = await fetchRegulation(url);
      logger.info("Ingested regulation", {
        identifier: regulation.identifier,
        result: await storeRegulation(regulation),
        chunks: regulation.sections.length,
        version: regulation.amendedThrough,
      });
    } catch (error) {
      failed++;
      logger.error("Failed to ingest regulation", { url, error });
    }
  }

  // Kept, since an old regulation can still matter, but worth a look
  const stored = await getDb()
    .select({
      identifier: documents.identifier,
      url: documents.sourceUrl,
      repealedFrom: documents.repealedFrom,
    })
    .from(documents);
  for (const { identifier, url, repealedFrom } of stored) {
    if (!urls.includes(url)) {
      logger.warn("Stored regulation is no longer listed", {
        identifier,
        repealed_from: repealedFrom,
      });
    }
  }

  logger.info("Ingestion finished", { total: urls.length, failed });
  if (failed > 0) process.exitCode = 1;
}

run()
  .catch((error) => {
    logger.error("Ingestion failed", { error });
    process.exitCode = 1;
  })
  .finally(closeDb);
