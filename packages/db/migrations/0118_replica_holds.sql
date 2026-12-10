CREATE TABLE "replica_hold_audit" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL,
	"actor" text NOT NULL,
	"action" text NOT NULL,
	"hold_id" uuid NOT NULL,
	"replica_id" uuid NOT NULL,
	"person_id" uuid NOT NULL,
	"jd_area" text NOT NULL,
	"rows" integer,
	"detail" jsonb,
	CONSTRAINT "replica_hold_audit_action_known" CHECK ("replica_hold_audit"."action" IN ('request', 'grant', 'decline', 'revoke', 'expire', 'serve')),
	CONSTRAINT "replica_hold_audit_actor_is_identity" CHECK ("replica_hold_audit"."actor" ~ '^(?:human:[A-Za-z0-9][A-Za-z0-9_-]*|agent:[a-z0-9][a-z0-9_-]*|agent:[A-Za-z0-9][A-Za-z0-9_-]*/[a-z0-9][a-z0-9-]{0,31}|agent:[A-Za-z0-9][A-Za-z0-9_-]*/[a-z0-9][a-z0-9-]{0,31} as [a-z0-9][a-z0-9_-]* via delegation:[A-Za-z0-9][A-Za-z0-9_-]*)$'),
	CONSTRAINT "replica_hold_audit_area_sensitive" CHECK ("replica_hold_audit"."jd_area" IN ('60-69', '70-79'))
);
--> statement-breakpoint
CREATE TABLE "replica_holds" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"replica_id" uuid NOT NULL,
	"person_id" uuid NOT NULL,
	"jd_area" text NOT NULL,
	"reason" text NOT NULL,
	"status" text NOT NULL,
	"requested_at" timestamp with time zone DEFAULT now() NOT NULL,
	"decided_by" text,
	"decided_at" timestamp with time zone,
	"expires_at" timestamp with time zone,
	"revoked_at" timestamp with time zone,
	"revoked_by" text,
	CONSTRAINT "replica_holds_area_sensitive" CHECK ("replica_holds"."jd_area" IN ('60-69', '70-79')),
	CONSTRAINT "replica_holds_reason_bounded" CHECK (length(btrim("replica_holds"."reason")) BETWEEN 1 AND 280),
	CONSTRAINT "replica_holds_status_known" CHECK ("replica_holds"."status" IN ('requested', 'granted', 'declined', 'revoked', 'expired')),
	CONSTRAINT "replica_holds_decided_together" CHECK (("replica_holds"."decided_at" IS NULL) = ("replica_holds"."decided_by" IS NULL)),
	CONSTRAINT "replica_holds_granted_ends" CHECK ("replica_holds"."status" NOT IN ('granted', 'expired') OR ("replica_holds"."expires_at" IS NOT NULL
        AND "replica_holds"."decided_at" IS NOT NULL AND "replica_holds"."expires_at" > "replica_holds"."decided_at"
        AND "replica_holds"."expires_at" <= "replica_holds"."decided_at" + interval '90 days')),
	CONSTRAINT "replica_holds_revoked_together" CHECK (("replica_holds"."status" = 'revoked') = ("replica_holds"."revoked_at" IS NOT NULL AND "replica_holds"."revoked_by" IS NOT NULL)),
	CONSTRAINT "replica_holds_identities" CHECK (("replica_holds"."decided_by" IS NULL OR "replica_holds"."decided_by" ~ '^(?:human:[A-Za-z0-9][A-Za-z0-9_-]*|agent:[a-z0-9][a-z0-9_-]*|agent:[A-Za-z0-9][A-Za-z0-9_-]*/[a-z0-9][a-z0-9-]{0,31}|agent:[A-Za-z0-9][A-Za-z0-9_-]*/[a-z0-9][a-z0-9-]{0,31} as [a-z0-9][a-z0-9_-]* via delegation:[A-Za-z0-9][A-Za-z0-9_-]*)$')
        AND ("replica_holds"."revoked_by" IS NULL OR "replica_holds"."revoked_by" ~ '^(?:human:[A-Za-z0-9][A-Za-z0-9_-]*|agent:[a-z0-9][a-z0-9_-]*|agent:[A-Za-z0-9][A-Za-z0-9_-]*/[a-z0-9][a-z0-9-]{0,31}|agent:[A-Za-z0-9][A-Za-z0-9_-]*/[a-z0-9][a-z0-9-]{0,31} as [a-z0-9][a-z0-9_-]* via delegation:[A-Za-z0-9][A-Za-z0-9_-]*)$'))
);
--> statement-breakpoint
ALTER TABLE "replicas" DROP CONSTRAINT "replicas_platform_known";--> statement-breakpoint
ALTER TABLE "replica_holds" ADD CONSTRAINT "replica_holds_replica_id_replicas_id_fk" FOREIGN KEY ("replica_id") REFERENCES "public"."replicas"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "replica_holds" ADD CONSTRAINT "replica_holds_person_id_people_id_fk" FOREIGN KEY ("person_id") REFERENCES "public"."people"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "replica_hold_audit_hold" ON "replica_hold_audit" USING btree ("hold_id");--> statement-breakpoint
CREATE INDEX "replica_holds_replica" ON "replica_holds" USING btree ("replica_id");--> statement-breakpoint
CREATE UNIQUE INDEX "replica_holds_one_open" ON "replica_holds" USING btree ("replica_id","jd_area") WHERE "replica_holds"."status" IN ('requested', 'granted');--> statement-breakpoint
ALTER TABLE "replicas" ADD CONSTRAINT "replicas_platform_known" CHECK ("replicas"."platform" IN ('browser', 'desktop'));--> statement-breakpoint
CREATE FUNCTION replica_hold_audit_refuse_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'replica_hold_audit is append-only' USING ERRCODE = 'P0001';
END
$$;
--> statement-breakpoint
CREATE TRIGGER replica_hold_audit_no_update_or_delete BEFORE UPDATE OR DELETE ON replica_hold_audit FOR EACH ROW EXECUTE FUNCTION replica_hold_audit_refuse_change();
--> statement-breakpoint
CREATE TRIGGER replica_hold_audit_no_truncate BEFORE TRUNCATE ON replica_hold_audit FOR EACH STATEMENT EXECUTE FUNCTION replica_hold_audit_refuse_change();
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON replica_holds TO uw_app;
--> statement-breakpoint
GRANT SELECT, INSERT ON replica_hold_audit TO uw_app;
--> statement-breakpoint
REVOKE UPDATE, DELETE, TRUNCATE ON replica_hold_audit FROM PUBLIC, uw_app;
