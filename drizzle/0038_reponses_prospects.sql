CREATE TABLE "prospect_replies" (
	"seq" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "prospect_replies_seq_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"message_id" text NOT NULL,
	"received_at" timestamp with time zone NOT NULL,
	"from_email" text NOT NULL,
	"subject" text NOT NULL,
	"excerpt" text,
	"kind" text NOT NULL,
	"reason" text,
	"bounced" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"reply_to" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"prospect_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX "prospect_replies_message_key" ON "prospect_replies" USING btree ("message_id");--> statement-breakpoint
CREATE INDEX "prospect_replies_created_idx" ON "prospect_replies" USING btree ("created_at");