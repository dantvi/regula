ALTER TABLE "documents" ADD COLUMN "identifier" text NOT NULL;
--> statement-breakpoint
ALTER TABLE "documents" ADD COLUMN "effective_from" date;
--> statement-breakpoint
ALTER TABLE "documents" ADD COLUMN "repealed_from" date;
--> statement-breakpoint
ALTER TABLE "documents" ADD CONSTRAINT "documents_identifier_unique" UNIQUE("identifier");
--> statement-breakpoint
ALTER TABLE "chunks" ADD COLUMN "position" integer NOT NULL;
--> statement-breakpoint
ALTER TABLE "chunks" ADD COLUMN "kind" text NOT NULL;
--> statement-breakpoint
ALTER TABLE "chunks" ADD COLUMN "chapter" text;
--> statement-breakpoint
ALTER TABLE "chunks" ADD COLUMN "heading" text;
--> statement-breakpoint
ALTER TABLE "chunks" ADD COLUMN "url" text NOT NULL;
--> statement-breakpoint
ALTER TABLE "chunks" ADD CONSTRAINT "chunks_document_id_position_unique" UNIQUE("document_id","position");
