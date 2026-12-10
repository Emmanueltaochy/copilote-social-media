ALTER TABLE "comments" ADD COLUMN "slide" integer;--> statement-breakpoint
ALTER TABLE "comments" ADD COLUMN "status" text DEFAULT 'ouvert' NOT NULL;--> statement-breakpoint
ALTER TABLE "comments" ADD COLUMN "handled_note" text;--> statement-breakpoint
ALTER TABLE "comments" ADD COLUMN "handled_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "comments" ADD COLUMN "handled_by_id" uuid;--> statement-breakpoint
ALTER TABLE "comments" ADD CONSTRAINT "comments_handled_by_id_users_id_fk" FOREIGN KEY ("handled_by_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
-- Les messages de l'agence ne sont pas des retours à traiter ; les retours sur
-- un contenu déjà publié sont considérés comme traités.
UPDATE "comments" SET "status" = 'traite' WHERE "author_id" IS NULL OR "author_id" IN (SELECT "id" FROM "users" WHERE "role" <> 'client') OR "content_id" IN (SELECT "id" FROM "contents" WHERE "published_at" IS NOT NULL);
