CREATE TABLE "meeting_creates" (
	"page_id" uuid PRIMARY KEY NOT NULL,
	"request_digest" text NOT NULL,
	"calendar_source_id" uuid,
	"attendees" text[] DEFAULT '{}'::text[] NOT NULL,
	CONSTRAINT "meeting_creates_request_digest_form" CHECK ("meeting_creates"."request_digest" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "meeting_creates_attendees_bounded" CHECK (cardinality("meeting_creates"."attendees") <= 200)
);
--> statement-breakpoint
ALTER TABLE "tasks" ADD COLUMN "suggestion_dismissed" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "calendar_sources" ADD COLUMN "previous_watch_channel_id" text;--> statement-breakpoint
ALTER TABLE "calendar_sources" ADD COLUMN "previous_watch_resource_id" text;--> statement-breakpoint
ALTER TABLE "meetings" ADD COLUMN "entity_suggestion_id" uuid;--> statement-breakpoint
ALTER TABLE "meeting_creates" ADD CONSTRAINT "meeting_creates_page_id_meetings_page_id_fk" FOREIGN KEY ("page_id") REFERENCES "public"."meetings"("page_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "meeting_creates" ADD CONSTRAINT "meeting_creates_calendar_source_id_calendar_sources_id_fk" FOREIGN KEY ("calendar_source_id") REFERENCES "public"."calendar_sources"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "meetings" ADD CONSTRAINT "meetings_entity_suggestion_id_meeting_link_suggestions_id_fk" FOREIGN KEY ("entity_suggestion_id") REFERENCES "public"."meeting_link_suggestions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "calendar_sources_previous_watch_channel" ON "calendar_sources" USING btree ("previous_watch_channel_id");--> statement-breakpoint
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_suggestion_dismissed_only_dismissed" CHECK (NOT "tasks"."suggestion_dismissed" OR "tasks"."status" = 'dismissed');--> statement-breakpoint
ALTER TABLE "calendar_sources" ADD CONSTRAINT "calendar_sources_previous_watch_paired" CHECK (("calendar_sources"."previous_watch_channel_id" IS NULL) = ("calendar_sources"."previous_watch_resource_id" IS NULL));--> statement-breakpoint
ALTER TABLE "meetings" ADD CONSTRAINT "meetings_entity_suggestion_assisted" CHECK ("meetings"."entity_suggestion_id" IS NULL OR "meetings"."entity_join" = 'assisted');