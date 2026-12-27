import { date, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";

export const documents = pgTable("documents", {
  id: uuid("id").primaryKey().defaultRandom(),
  /** Such as "AFS 2023:10" */
  identifier: text("identifier").notNull().unique(),
  sourceUrl: text("source_url").notNull(),
  title: text("title").notNull(),
  /** Hash of the parsed text, used to skip unchanged documents */
  checksum: text("checksum").notNull(),
  /** The latest amendment included, such as "AFS 2025:1" */
  version: text("version"),
  effectiveFrom: date("effective_from"),
  /** The first day the document no longer applies */
  repealedFrom: date("repealed_from"),
  ingestedAt: timestamp("ingested_at").notNull().defaultNow(),
});
