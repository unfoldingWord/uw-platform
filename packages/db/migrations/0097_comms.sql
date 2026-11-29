CREATE TABLE "channel_checks" (
	"id" uuid PRIMARY KEY NOT NULL,
	"jd_area" text NOT NULL,
	"channel" text,
	"checked_at" timestamp with time zone NOT NULL,
	"outcome" text NOT NULL,
	"readers_missing" uuid[] DEFAULT '{}'::uuid[] NOT NULL,
	"members_without_read" text[] DEFAULT '{}'::text[] NOT NULL,
	"members_without_read_count" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "channel_checks_outcome_known" CHECK ("channel_checks"."outcome" IN ('in_step', 'drift', 'not_mapped', 'channel_unreadable', 'zulip_unreachable', 'not_wired')),
	CONSTRAINT "channel_checks_area_form" CHECK ("channel_checks"."jd_area" ~ '^([0-9])0-\1[9]$'),
	CONSTRAINT "channel_checks_count_counted" CHECK ("channel_checks"."members_without_read_count" >= 0)
);
--> statement-breakpoint
CREATE TABLE "chat_filings" (
	"zulip_message_id" bigint PRIMARY KEY NOT NULL,
	"channel" text NOT NULL,
	"topic" text NOT NULL,
	"sender_email" text NOT NULL,
	"sender_person_id" uuid,
	"word" text NOT NULL,
	"outcome" text NOT NULL,
	"refusal_reason" text,
	"page_id" uuid,
	"created_task_id" uuid,
	"created_page_id" uuid,
	"review_set_id" uuid,
	"trace_id" text NOT NULL,
	"received_at" timestamp with time zone NOT NULL,
	CONSTRAINT "chat_filings_word_known" CHECK ("chat_filings"."word" IN ('task', 'intake', 'idea', 'decision', 'action', 'help')),
	CONSTRAINT "chat_filings_outcome_known" CHECK ("chat_filings"."outcome" IN ('filed', 'captured', 'review_set', 'refused')),
	CONSTRAINT "chat_filings_refusal_with_reason" CHECK (("chat_filings"."outcome" = 'refused') = ("chat_filings"."refusal_reason" IS NOT NULL)),
	CONSTRAINT "chat_filings_refusal_reason_known" CHECK ("chat_filings"."refusal_reason" IS NULL OR "chat_filings"."refusal_reason" IN ('sender_unknown', 'not_permitted', 'topic_not_linked', 'channel_not_mapped', 'capture_no_anchor', 'page_not_found'))
);
--> statement-breakpoint
CREATE TABLE "page_topic_links" (
	"page_id" uuid PRIMARY KEY NOT NULL,
	"jd_area" text NOT NULL,
	"channel" text NOT NULL,
	"topic" text NOT NULL,
	"linked_by" text NOT NULL,
	"linked_at" timestamp with time zone NOT NULL,
	CONSTRAINT "page_topic_links_topic_given" CHECK (length("page_topic_links"."topic") BETWEEN 1 AND 60 AND position('/' in "page_topic_links"."topic") = 0 AND btrim("page_topic_links"."topic") = "page_topic_links"."topic"),
	CONSTRAINT "page_topic_links_channel_given" CHECK (length(btrim("page_topic_links"."channel")) BETWEEN 1 AND 60),
	CONSTRAINT "page_topic_links_area_form" CHECK ("page_topic_links"."jd_area" ~ '^([0-9])0-\1[9]$'),
	CONSTRAINT "page_topic_links_linked_by_identity" CHECK ("page_topic_links"."linked_by" ~ '^(?:human:[A-Za-z0-9][A-Za-z0-9_-]*|agent:[a-z0-9][a-z0-9_-]*|agent:[A-Za-z0-9][A-Za-z0-9_-]*/[a-z0-9][a-z0-9-]{0,31}|agent:[A-Za-z0-9][A-Za-z0-9_-]*/[a-z0-9][a-z0-9-]{0,31} as [a-z0-9][a-z0-9_-]* via delegation:[A-Za-z0-9][A-Za-z0-9_-]*)$')
);
--> statement-breakpoint
CREATE TABLE "calendar_event_attendees" (
	"event_row_id" uuid NOT NULL,
	"email" text NOT NULL,
	"person_id" uuid,
	"response" text NOT NULL,
	CONSTRAINT "calendar_event_attendees_pk" PRIMARY KEY("event_row_id","email"),
	CONSTRAINT "calendar_event_attendees_response_known" CHECK ("calendar_event_attendees"."response" IN ('needs_action', 'declined', 'tentative', 'accepted'))
);
--> statement-breakpoint
CREATE TABLE "calendar_events" (
	"id" uuid PRIMARY KEY NOT NULL,
	"source_id" uuid NOT NULL,
	"event_id" text NOT NULL,
	"ical_uid" text,
	"recurring_event_id" text,
	"status" text NOT NULL,
	"summary" text DEFAULT '' NOT NULL,
	"starts_at" timestamp with time zone NOT NULL,
	"ends_at" timestamp with time zone NOT NULL,
	"all_day" boolean DEFAULT false NOT NULL,
	"time_zone" text,
	"organizer_email" text,
	"zoom_meeting_id" text,
	"platform_page_ids" uuid[] DEFAULT '{}'::uuid[] NOT NULL,
	"html_link" text,
	"etag" text,
	"source_updated_at" timestamp with time zone,
	"synced_at" timestamp with time zone NOT NULL,
	CONSTRAINT "calendar_events_status_known" CHECK ("calendar_events"."status" IN ('confirmed', 'tentative', 'cancelled')),
	CONSTRAINT "calendar_events_summary_bounded" CHECK (length("calendar_events"."summary") <= 500)
);
--> statement-breakpoint
CREATE TABLE "calendar_sources" (
	"id" uuid PRIMARY KEY NOT NULL,
	"google_calendar_id" text NOT NULL,
	"jd_area" text NOT NULL,
	"entity_page_id" uuid,
	"label" text NOT NULL,
	"watched_by" text NOT NULL,
	"watch_channel_id" text,
	"watch_resource_id" text,
	"watch_expires_at" timestamp with time zone,
	"sync_token" text,
	"dirty_since" timestamp with time zone,
	"last_synced_at" timestamp with time zone,
	"last_sync_outcome" text DEFAULT 'not_wired' NOT NULL,
	"paused_reason" text,
	CONSTRAINT "calendar_sources_calendar" UNIQUE("google_calendar_id"),
	CONSTRAINT "calendar_sources_last_sync_outcome_known" CHECK ("calendar_sources"."last_sync_outcome" IN ('ok', 'refused', 'unreachable', 'token_expired', 'not_wired')),
	CONSTRAINT "calendar_sources_paused_reason_known" CHECK ("calendar_sources"."paused_reason" IS NULL OR "calendar_sources"."paused_reason" IN ('watch_paused')),
	CONSTRAINT "calendar_sources_watched_by_human" CHECK ("calendar_sources"."watched_by" ~ '^human:[A-Za-z0-9][A-Za-z0-9_-]*$'),
	CONSTRAINT "calendar_sources_area_form" CHECK ("calendar_sources"."jd_area" ~ '^([0-9])0-\1[9]$'),
	CONSTRAINT "calendar_sources_label_given" CHECK (length(btrim("calendar_sources"."label")) BETWEEN 1 AND 200)
);
--> statement-breakpoint
CREATE TABLE "meeting_link_suggestions" (
	"id" uuid PRIMARY KEY NOT NULL,
	"meeting_page_id" uuid NOT NULL,
	"entity_page_id" uuid NOT NULL,
	"confidence_bp" integer NOT NULL,
	"why" text NOT NULL,
	"proposed_by" text NOT NULL,
	"engine" text,
	"model" text,
	"state" text NOT NULL,
	"decided_by" text,
	"decided_at" timestamp with time zone,
	"request_id" uuid NOT NULL,
	"trace_id" text NOT NULL,
	CONSTRAINT "meeting_link_suggestions_confidence_bp_range" CHECK ("meeting_link_suggestions"."confidence_bp" BETWEEN 0 AND 10000),
	CONSTRAINT "meeting_link_suggestions_why_given" CHECK (length(btrim("meeting_link_suggestions"."why")) BETWEEN 1 AND 300),
	CONSTRAINT "meeting_link_suggestions_state_known" CHECK ("meeting_link_suggestions"."state" IN ('pending', 'applied', 'accepted', 'rejected', 'undone')),
	CONSTRAINT "meeting_link_suggestions_proposed_by_identity" CHECK ("meeting_link_suggestions"."proposed_by" ~ '^(?:human:[A-Za-z0-9][A-Za-z0-9_-]*|agent:[a-z0-9][a-z0-9_-]*|agent:[A-Za-z0-9][A-Za-z0-9_-]*/[a-z0-9][a-z0-9-]{0,31}|agent:[A-Za-z0-9][A-Za-z0-9_-]*/[a-z0-9][a-z0-9-]{0,31} as [a-z0-9][a-z0-9_-]* via delegation:[A-Za-z0-9][A-Za-z0-9_-]*)$'),
	CONSTRAINT "meeting_link_suggestions_decided_by_human" CHECK ("meeting_link_suggestions"."decided_by" IS NULL OR "meeting_link_suggestions"."decided_by" ~ '^human:[A-Za-z0-9][A-Za-z0-9_-]*$'),
	CONSTRAINT "meeting_link_suggestions_decided_together" CHECK (("meeting_link_suggestions"."decided_by" IS NULL) = ("meeting_link_suggestions"."decided_at" IS NULL) AND ("meeting_link_suggestions"."decided_by" IS NULL) = ("meeting_link_suggestions"."state" IN ('pending', 'applied')))
);
--> statement-breakpoint
CREATE TABLE "meeting_recordings" (
	"id" uuid PRIMARY KEY NOT NULL,
	"meeting_page_id" uuid,
	"zoom_meeting_uuid" text NOT NULL,
	"zoom_file_id" text NOT NULL,
	"file_kind" text NOT NULL,
	"content_type" text NOT NULL,
	"bytes" bigint,
	"r2_key" text,
	"sha256" text,
	"state" text NOT NULL,
	"failure_reason" text,
	"host_email" text,
	"recorded_from" timestamp with time zone NOT NULL,
	"recorded_to" timestamp with time zone NOT NULL,
	"stored_at" timestamp with time zone,
	CONSTRAINT "meeting_recordings_zoom_file" UNIQUE("zoom_file_id"),
	CONSTRAINT "meeting_recordings_state_known" CHECK ("meeting_recordings"."state" IN ('pending', 'copying', 'stored', 'too_large', 'failed', 'not_wired')),
	CONSTRAINT "meeting_recordings_file_kind_known" CHECK ("meeting_recordings"."file_kind" IN ('video', 'audio')),
	CONSTRAINT "meeting_recordings_stored_complete" CHECK ("meeting_recordings"."state" <> 'stored' OR ("meeting_recordings"."r2_key" IS NOT NULL AND "meeting_recordings"."sha256" IS NOT NULL AND "meeting_recordings"."bytes" IS NOT NULL AND "meeting_recordings"."stored_at" IS NOT NULL)),
	CONSTRAINT "meeting_recordings_bytes_bounded" CHECK ("meeting_recordings"."bytes" IS NULL OR "meeting_recordings"."bytes" BETWEEN 0 AND 4294967296),
	CONSTRAINT "meeting_recordings_sha256_form" CHECK ("meeting_recordings"."sha256" IS NULL OR "meeting_recordings"."sha256" ~ '^[0-9a-f]{64}$')
);
--> statement-breakpoint
CREATE TABLE "meeting_series" (
	"id" uuid PRIMARY KEY NOT NULL,
	"jd_area" text NOT NULL,
	"source_id" uuid,
	"recurring_event_id" text,
	"zoom_meeting_id" text,
	"entity_page_id" uuid,
	"set_by" text NOT NULL,
	"set_at" timestamp with time zone NOT NULL,
	CONSTRAINT "meeting_series_keyed" CHECK ("meeting_series"."recurring_event_id" IS NOT NULL OR "meeting_series"."zoom_meeting_id" IS NOT NULL),
	CONSTRAINT "meeting_series_area_form" CHECK ("meeting_series"."jd_area" ~ '^([0-9])0-\1[9]$'),
	CONSTRAINT "meeting_series_set_by_identity" CHECK ("meeting_series"."set_by" ~ '^(?:human:[A-Za-z0-9][A-Za-z0-9_-]*|agent:[a-z0-9][a-z0-9_-]*|agent:[A-Za-z0-9][A-Za-z0-9_-]*/[a-z0-9][a-z0-9-]{0,31}|agent:[A-Za-z0-9][A-Za-z0-9_-]*/[a-z0-9][a-z0-9-]{0,31} as [a-z0-9][a-z0-9_-]* via delegation:[A-Za-z0-9][A-Za-z0-9_-]*)$')
);
--> statement-breakpoint
CREATE TABLE "meetings" (
	"page_id" uuid PRIMARY KEY NOT NULL,
	"jd_area" text NOT NULL,
	"calendar_event_row_id" uuid,
	"zoom_meeting_id" text,
	"zoom_meeting_uuid" text,
	"series_id" uuid,
	"organizer_person_id" uuid,
	"entity_join" text DEFAULT 'none' NOT NULL,
	"starts_at" timestamp with time zone NOT NULL,
	"ends_at" timestamp with time zone NOT NULL,
	"time_zone" text,
	"calendar_create" text DEFAULT 'not_asked' NOT NULL,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	CONSTRAINT "meetings_calendar_event" UNIQUE("calendar_event_row_id"),
	CONSTRAINT "meetings_zoom_uuid" UNIQUE("zoom_meeting_uuid"),
	CONSTRAINT "meetings_entity_join_known" CHECK ("meetings"."entity_join" IN ('created', 'calendar_source', 'series', 'agenda_link', 'topic_link', 'assisted', 'person', 'none')),
	CONSTRAINT "meetings_calendar_create_known" CHECK ("meetings"."calendar_create" IN ('not_asked', 'created', 'failed', 'not_wired')),
	CONSTRAINT "meetings_ends_after_starts" CHECK ("meetings"."ends_at" > "meetings"."starts_at"),
	CONSTRAINT "meetings_area_form" CHECK ("meetings"."jd_area" ~ '^([0-9])0-\1[9]$'),
	CONSTRAINT "meetings_created_by_identity" CHECK ("meetings"."created_by" ~ '^(?:human:[A-Za-z0-9][A-Za-z0-9_-]*|agent:[a-z0-9][a-z0-9_-]*|agent:[A-Za-z0-9][A-Za-z0-9_-]*/[a-z0-9][a-z0-9-]{0,31}|agent:[A-Za-z0-9][A-Za-z0-9_-]*/[a-z0-9][a-z0-9-]{0,31} as [a-z0-9][a-z0-9_-]* via delegation:[A-Za-z0-9][A-Za-z0-9_-]*)$')
);
--> statement-breakpoint
CREATE TABLE "task_origins" (
	"task_id" uuid PRIMARY KEY NOT NULL,
	"origin" text NOT NULL,
	"meeting_page_id" uuid,
	"transcript_page_id" uuid,
	"line_no" integer,
	"excerpt" text,
	"zulip_message_id" bigint,
	"stated_due" date,
	"recorded_by" text NOT NULL,
	"recorded_at" timestamp with time zone NOT NULL,
	CONSTRAINT "task_origins_origin_known" CHECK ("task_origins"."origin" IN ('chat', 'meeting', 'agent')),
	CONSTRAINT "task_origins_line_with_transcript" CHECK (("task_origins"."line_no" IS NULL) OR ("task_origins"."transcript_page_id" IS NOT NULL AND "task_origins"."line_no" >= 1)),
	CONSTRAINT "task_origins_excerpt_bounded" CHECK ("task_origins"."excerpt" IS NULL OR length("task_origins"."excerpt") <= 300),
	CONSTRAINT "task_origins_recorded_by_identity" CHECK ("task_origins"."recorded_by" ~ '^(?:human:[A-Za-z0-9][A-Za-z0-9_-]*|agent:[a-z0-9][a-z0-9_-]*|agent:[A-Za-z0-9][A-Za-z0-9_-]*/[a-z0-9][a-z0-9-]{0,31}|agent:[A-Za-z0-9][A-Za-z0-9_-]*/[a-z0-9][a-z0-9-]{0,31} as [a-z0-9][a-z0-9_-]* via delegation:[A-Za-z0-9][A-Za-z0-9_-]*)$')
);
--> statement-breakpoint
ALTER TABLE "page_versions" DROP CONSTRAINT "page_versions_type_known";--> statement-breakpoint
ALTER TABLE "pages" DROP CONSTRAINT "pages_type_known";--> statement-breakpoint
ALTER TABLE "webhook_deliveries" DROP CONSTRAINT "webhook_deliveries_source_known";--> statement-breakpoint
ALTER TABLE "page_comments" ADD COLUMN "via" text DEFAULT 'web' NOT NULL;--> statement-breakpoint
ALTER TABLE "page_comments" ADD COLUMN "zulip_message_id" bigint;--> statement-breakpoint
ALTER TABLE "chat_filings" ADD CONSTRAINT "chat_filings_page_id_pages_id_fk" FOREIGN KEY ("page_id") REFERENCES "public"."pages"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chat_filings" ADD CONSTRAINT "chat_filings_created_task_id_tasks_id_fk" FOREIGN KEY ("created_task_id") REFERENCES "public"."tasks"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chat_filings" ADD CONSTRAINT "chat_filings_created_page_id_pages_id_fk" FOREIGN KEY ("created_page_id") REFERENCES "public"."pages"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "page_topic_links" ADD CONSTRAINT "page_topic_links_page_id_pages_id_fk" FOREIGN KEY ("page_id") REFERENCES "public"."pages"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "calendar_event_attendees" ADD CONSTRAINT "calendar_event_attendees_event_row_id_calendar_events_id_fk" FOREIGN KEY ("event_row_id") REFERENCES "public"."calendar_events"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "calendar_events" ADD CONSTRAINT "calendar_events_source_id_calendar_sources_id_fk" FOREIGN KEY ("source_id") REFERENCES "public"."calendar_sources"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "calendar_sources" ADD CONSTRAINT "calendar_sources_entity_page_id_pages_id_fk" FOREIGN KEY ("entity_page_id") REFERENCES "public"."pages"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "meeting_link_suggestions" ADD CONSTRAINT "meeting_link_suggestions_meeting_page_id_pages_id_fk" FOREIGN KEY ("meeting_page_id") REFERENCES "public"."pages"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "meeting_link_suggestions" ADD CONSTRAINT "meeting_link_suggestions_entity_page_id_pages_id_fk" FOREIGN KEY ("entity_page_id") REFERENCES "public"."pages"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "meeting_recordings" ADD CONSTRAINT "meeting_recordings_meeting_page_id_pages_id_fk" FOREIGN KEY ("meeting_page_id") REFERENCES "public"."pages"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "meeting_series" ADD CONSTRAINT "meeting_series_source_id_calendar_sources_id_fk" FOREIGN KEY ("source_id") REFERENCES "public"."calendar_sources"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "meeting_series" ADD CONSTRAINT "meeting_series_entity_page_id_pages_id_fk" FOREIGN KEY ("entity_page_id") REFERENCES "public"."pages"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "meetings" ADD CONSTRAINT "meetings_page_id_pages_id_fk" FOREIGN KEY ("page_id") REFERENCES "public"."pages"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "meetings" ADD CONSTRAINT "meetings_calendar_event_row_id_calendar_events_id_fk" FOREIGN KEY ("calendar_event_row_id") REFERENCES "public"."calendar_events"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "meetings" ADD CONSTRAINT "meetings_series_id_meeting_series_id_fk" FOREIGN KEY ("series_id") REFERENCES "public"."meeting_series"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task_origins" ADD CONSTRAINT "task_origins_task_id_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "public"."tasks"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task_origins" ADD CONSTRAINT "task_origins_meeting_page_id_pages_id_fk" FOREIGN KEY ("meeting_page_id") REFERENCES "public"."pages"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task_origins" ADD CONSTRAINT "task_origins_transcript_page_id_pages_id_fk" FOREIGN KEY ("transcript_page_id") REFERENCES "public"."pages"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "channel_checks_area" ON "channel_checks" USING btree ("jd_area","checked_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "chat_filings_page" ON "chat_filings" USING btree ("page_id","received_at");--> statement-breakpoint
CREATE UNIQUE INDEX "page_topic_links_topic" ON "page_topic_links" USING btree (lower("channel"),lower("topic"));--> statement-breakpoint
CREATE UNIQUE INDEX "calendar_event_attendees_email" ON "calendar_event_attendees" USING btree ("event_row_id",lower("email"));--> statement-breakpoint
CREATE UNIQUE INDEX "calendar_events_source_event" ON "calendar_events" USING btree ("source_id","event_id");--> statement-breakpoint
CREATE INDEX "calendar_events_zoom" ON "calendar_events" USING btree ("zoom_meeting_id","starts_at");--> statement-breakpoint
CREATE INDEX "calendar_events_recurring" ON "calendar_events" USING btree ("recurring_event_id");--> statement-breakpoint
CREATE INDEX "calendar_sources_watch_channel" ON "calendar_sources" USING btree ("watch_channel_id");--> statement-breakpoint
CREATE UNIQUE INDEX "meeting_link_suggestions_pending" ON "meeting_link_suggestions" USING btree ("meeting_page_id","entity_page_id") WHERE "meeting_link_suggestions"."state" = 'pending';--> statement-breakpoint
CREATE INDEX "meeting_link_suggestions_meeting" ON "meeting_link_suggestions" USING btree ("meeting_page_id");--> statement-breakpoint
CREATE INDEX "meeting_recordings_meeting" ON "meeting_recordings" USING btree ("meeting_page_id");--> statement-breakpoint
CREATE INDEX "meeting_recordings_zoom_uuid" ON "meeting_recordings" USING btree ("zoom_meeting_uuid");--> statement-breakpoint
CREATE UNIQUE INDEX "meeting_series_recurring" ON "meeting_series" USING btree ("source_id","recurring_event_id");--> statement-breakpoint
CREATE INDEX "meetings_zoom" ON "meetings" USING btree ("zoom_meeting_id","starts_at");--> statement-breakpoint
CREATE INDEX "meetings_area_starts" ON "meetings" USING btree ("jd_area","starts_at");--> statement-breakpoint
CREATE INDEX "task_origins_meeting" ON "task_origins" USING btree ("meeting_page_id");--> statement-breakpoint
CREATE UNIQUE INDEX "page_comments_zulip_message" ON "page_comments" USING btree ("zulip_message_id");--> statement-breakpoint
ALTER TABLE "page_comments" ADD CONSTRAINT "page_comments_via_known" CHECK ("page_comments"."via" IN ('web', 'mcp', 'zulip'));--> statement-breakpoint
ALTER TABLE "page_versions" ADD CONSTRAINT "page_versions_type_known" CHECK ("page_versions"."type" IN ('skill', 'learning', 'persona', 'product', 'system_goal', 'product_strategy', 'data_sources', 'issue', 'platform', 'decision', 'knowledge', 'entry', 'profile', 'policy', 'portfolio', 'program', 'project', 'okr', 'charter', 'resource', 'measure', 'dashboard', 'impact_story', 'meeting', 'transcript', 'intake'));--> statement-breakpoint
ALTER TABLE "pages" ADD CONSTRAINT "pages_type_known" CHECK ("pages"."type" IN ('skill', 'learning', 'persona', 'product', 'system_goal', 'product_strategy', 'data_sources', 'issue', 'platform', 'decision', 'knowledge', 'entry', 'profile', 'policy', 'portfolio', 'program', 'project', 'okr', 'charter', 'resource', 'measure', 'dashboard', 'impact_story', 'meeting', 'transcript', 'intake'));--> statement-breakpoint
ALTER TABLE "webhook_deliveries" ADD CONSTRAINT "webhook_deliveries_source_known" CHECK ("webhook_deliveries"."source" IN ('github', 'zulip', 'zulip-assistant', 'zoom', 'google_calendar'));