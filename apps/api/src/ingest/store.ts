import { createHash } from "crypto";
import type { Regulation } from "@regula/ingestion";
import { eq } from "drizzle-orm";
import { getDb } from "../db";
import { chunks, documents } from "../db/schema";

const INSERT_BATCH = 500;

export type StoreResult = "created" | "updated" | "unchanged";

/**
 * Stores a regulation and its sections. If anything has changed, all its
 * chunks are replaced, so their embeddings have to be created again.
 */
export async function storeRegulation(
  regulation: Regulation,
): Promise<StoreResult> {
  const checksum = createHash("sha256")
    .update(JSON.stringify(regulation))
    .digest("hex");

  return getDb().transaction(async (tx) => {
    const [existing] = await tx
      .select({ id: documents.id, checksum: documents.checksum })
      .from(documents)
      .where(eq(documents.identifier, regulation.identifier))
      .for("update");
    if (existing?.checksum === checksum) return "unchanged";

    const values = {
      identifier: regulation.identifier,
      sourceUrl: regulation.url,
      title: regulation.title,
      checksum,
      version: regulation.amendedThrough,
      effectiveFrom: regulation.effectiveFrom,
      repealedFrom: regulation.repealedFrom,
      ingestedAt: new Date(),
    };
    const [document] = await tx
      .insert(documents)
      .values(values)
      .onConflictDoUpdate({ target: documents.identifier, set: values })
      .returning({ id: documents.id });

    await tx.delete(chunks).where(eq(chunks.documentId, document.id));
    const rows = regulation.sections.map((section, position) => ({
      ...section,
      documentId: document.id,
      position,
    }));
    for (let i = 0; i < rows.length; i += INSERT_BATCH) {
      await tx.insert(chunks).values(rows.slice(i, i + INSERT_BATCH));
    }
    return existing ? "updated" : "created";
  });
}
