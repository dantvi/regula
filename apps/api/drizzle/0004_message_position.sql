ALTER TABLE "messages" ADD COLUMN "position" integer NOT NULL;
--> statement-breakpoint
ALTER TABLE "messages" ADD CONSTRAINT "messages_conversation_id_position_unique" UNIQUE("conversation_id","position");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "conversations_user_id_updated_at_index" ON "conversations" USING btree ("user_id","updated_at");
