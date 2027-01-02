import { index, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";
import type { Language } from "@regula/shared";
import { users } from "./users";

export const conversations = pgTable(
  "conversations",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    /** The start of the first question */
    title: text("title"),
    language: text("language").$type<Language>().notNull().default("sv"),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    /** When the latest answer was saved */
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
  },
  (table) => [index().on(table.userId, table.updatedAt)],
);
