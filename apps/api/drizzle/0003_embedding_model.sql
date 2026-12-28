ALTER TABLE "chunks" ADD COLUMN "embedding_model" text;
--> statement-breakpoint
ALTER TABLE "chunks" ADD CONSTRAINT "chunks_embedding_has_model" CHECK (("embedding" IS NULL) = ("embedding_model" IS NULL));
