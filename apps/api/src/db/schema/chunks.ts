import {
  integer,
  pgTable,
  text,
  timestamp,
  unique,
  uuid,
  vector,
} from "drizzle-orm/pg-core";
import type { SectionKind } from "@regula/ingestion";
import { documents } from "./documents";

export const chunks = pgTable(
  "chunks",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    documentId: uuid("document_id")
      .notNull()
      .references(() => documents.id, { onDelete: "cascade" }),
    /** Order within the document */
    position: integer("position").notNull(),
    kind: text("kind").$type<SectionKind>().notNull(),
    chapter: text("chapter"),
    heading: text("heading"),
    section: text("section"),
    page: text("page"),
    url: text("url").notNull(),
    content: text("content").notNull(),
    embedding: vector("embedding", { dimensions: 1536 }),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (table) => [unique().on(table.documentId, table.position)],
);
