CREATE TABLE "meta_ad_days" (
	"ad_id" text NOT NULL,
	"day" date NOT NULL,
	"spend_cents" integer DEFAULT 0 NOT NULL,
	"impressions" integer DEFAULT 0 NOT NULL,
	"reach" integer DEFAULT 0 NOT NULL,
	"clicks" integer DEFAULT 0 NOT NULL,
	"results" integer,
	"interactions" integer,
	CONSTRAINT "meta_ad_days_ad_id_day_pk" PRIMARY KEY("ad_id","day")
);
--> statement-breakpoint
CREATE TABLE "meta_ads" (
	"id" text PRIMARY KEY NOT NULL,
	"client_id" uuid NOT NULL,
	"account_id" text,
	"campaign_id" text,
	"campaign_name" text,
	"ad_group_id" text,
	"ad_group_name" text,
	"ad_name" text,
	"image_url" text,
	"image_hash" text,
	"boost_id" text,
	"currency" text,
	"first_day" date,
	"last_day" date,
	"spend_cents" integer DEFAULT 0 NOT NULL,
	"impressions" integer DEFAULT 0 NOT NULL,
	"reach" integer,
	"reach_days_sum" integer DEFAULT 0 NOT NULL,
	"reach_days_max" integer DEFAULT 0 NOT NULL,
	"clicks" integer DEFAULT 0 NOT NULL,
	"results" integer,
	"results_label" text,
	"interactions" integer,
	"post_engagement" integer,
	"actions" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"social_post_id" text,
	"link_state" text,
	"suggested_post_id" text,
	"suggestion_score" integer,
	"suggestion_reason" text,
	"linked_by_id" uuid,
	"linked_at" timestamp with time zone,
	"synced_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "campaigns" ADD COLUMN "metricool_campaign_id" text;--> statement-breakpoint
ALTER TABLE "social_posts" ADD COLUMN "image_hash" text;--> statement-breakpoint
ALTER TABLE "meta_ad_days" ADD CONSTRAINT "meta_ad_days_ad_id_meta_ads_id_fk" FOREIGN KEY ("ad_id") REFERENCES "public"."meta_ads"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "meta_ads" ADD CONSTRAINT "meta_ads_client_id_clients_id_fk" FOREIGN KEY ("client_id") REFERENCES "public"."clients"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "meta_ads" ADD CONSTRAINT "meta_ads_social_post_id_social_posts_id_fk" FOREIGN KEY ("social_post_id") REFERENCES "public"."social_posts"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "meta_ads" ADD CONSTRAINT "meta_ads_linked_by_id_users_id_fk" FOREIGN KEY ("linked_by_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "meta_ad_days_day_idx" ON "meta_ad_days" USING btree ("day");--> statement-breakpoint
CREATE INDEX "meta_ads_client_idx" ON "meta_ads" USING btree ("client_id");--> statement-breakpoint
CREATE INDEX "meta_ads_post_idx" ON "meta_ads" USING btree ("social_post_id");