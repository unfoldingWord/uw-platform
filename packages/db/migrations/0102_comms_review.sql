ALTER TABLE "calendar_events" ADD COLUMN "withheld" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "calendar_sources" ADD COLUMN "page_token" text;--> statement-breakpoint
ALTER TABLE "calendar_sources" ADD COLUMN "dirty_generation" bigint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "calendar_sources" ADD COLUMN "walk_generation" bigint;--> statement-breakpoint
ALTER TABLE "calendar_sources" ADD COLUMN "full_scan_started_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "calendar_sources" ADD COLUMN "walked_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "calendar_sources" ADD COLUMN "walk_claim" uuid;--> statement-breakpoint
ALTER TABLE "calendar_sources" ADD COLUMN "walk_claimed_until" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "meeting_recordings" ADD COLUMN "attached_by" text;--> statement-breakpoint
ALTER TABLE "meeting_recordings" ADD COLUMN "copy_attempt" uuid;--> statement-breakpoint
ALTER TABLE "meeting_recordings" ADD COLUMN "copy_lease_until" timestamp with time zone;--> statement-breakpoint
CREATE INDEX "calendar_events_source_synced" ON "calendar_events" USING btree ("source_id","synced_at");--> statement-breakpoint
UPDATE "calendar_events" SET "zoom_meeting_id" = NULL, "withheld" = true WHERE "summary" = '' AND "html_link" IS NULL AND "organizer_email" IS NULL AND cardinality("platform_page_ids") = 0 AND "zoom_meeting_id" IS NOT NULL;--> statement-breakpoint
ALTER TABLE "calendar_events" ADD CONSTRAINT "calendar_events_withheld_blank" CHECK (NOT "calendar_events"."withheld" OR ("calendar_events"."summary" = '' AND "calendar_events"."zoom_meeting_id" IS NULL AND "calendar_events"."html_link" IS NULL AND "calendar_events"."organizer_email" IS NULL AND cardinality("calendar_events"."platform_page_ids") = 0));--> statement-breakpoint
ALTER TABLE "calendar_sources" ADD CONSTRAINT "calendar_sources_dirty_generation_nonnegative" CHECK ("calendar_sources"."dirty_generation" >= 0);--> statement-breakpoint
ALTER TABLE "calendar_sources" ADD CONSTRAINT "calendar_sources_walk_cursor_in_walk" CHECK (("calendar_sources"."page_token" IS NULL AND "calendar_sources"."full_scan_started_at" IS NULL) OR "calendar_sources"."walk_generation" IS NOT NULL);--> statement-breakpoint
ALTER TABLE "calendar_sources" ADD CONSTRAINT "calendar_sources_walk_claim_together" CHECK (("calendar_sources"."walk_claim" IS NULL) = ("calendar_sources"."walk_claimed_until" IS NULL));--> statement-breakpoint
ALTER TABLE "meeting_recordings" ADD CONSTRAINT "meeting_recordings_attached_by_human" CHECK ("meeting_recordings"."attached_by" IS NULL OR ("meeting_recordings"."attached_by" ~ '^human:[A-Za-z0-9][A-Za-z0-9_-]*$' AND "meeting_recordings"."meeting_page_id" IS NOT NULL));--> statement-breakpoint
ALTER TABLE "meeting_recordings" ADD CONSTRAINT "meeting_recordings_lease_paired" CHECK (("meeting_recordings"."copy_attempt" IS NULL) = ("meeting_recordings"."copy_lease_until" IS NULL));--> statement-breakpoint
ALTER TABLE "meeting_recordings" ADD CONSTRAINT "meeting_recordings_stored_unleased" CHECK ("meeting_recordings"."state" <> 'stored' OR "meeting_recordings"."copy_attempt" IS NULL);--> statement-breakpoint
CREATE FUNCTION meeting_recordings_refuse_reattach() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.meeting_page_id IS NOT NULL AND (NEW.meeting_page_id, NEW.attached_by)
    IS DISTINCT FROM (OLD.meeting_page_id, OLD.attached_by) THEN
    RAISE EXCEPTION 'a recording stays with the meeting it joined'
      USING ERRCODE = '23514', CONSTRAINT = 'meeting_recordings_attached', TABLE = 'meeting_recordings';
  END IF;
  RETURN NEW;
END
$$;
--> statement-breakpoint
CREATE TRIGGER meeting_recordings_attached BEFORE UPDATE ON meeting_recordings FOR EACH ROW EXECUTE FUNCTION meeting_recordings_refuse_reattach();
