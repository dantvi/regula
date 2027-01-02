import {
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  unique,
  uuid,
} from "drizzle-orm/pg-core";
import type { CitedAnswer } from "../../answer/cited";
import { conversations } from "./conversations";

export const messages = pgTable(
  "messages",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    conversationId: uuid("conversation_id")
      .notNull()
      .references(() => conversations.id, { onDelete: "cascade" }),
    /** Order within the conversation */
    position: integer("position").notNull(),
    role: text("role").$type<"user" | "assistant">().notNull(),
    content: text("content").notNull(),
    /**
     * Only for answers. The sources are copies, since a regulation can change
     * after the answer was given.
     */
    sourcesJson: jsonb("sources_json").$type<CitedAnswer>(),
    /** Only for answers. Includes rewriting the question. */
    tokensIn: integer("tokens_in"),
    tokensOut: integer("tokens_out"),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (table) => [unique().on(table.conversationId, table.position)],
);
