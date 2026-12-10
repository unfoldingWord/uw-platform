CREATE TABLE "replicas" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"person_id" uuid NOT NULL,
	"platform" text NOT NULL,
	"label" text NOT NULL,
	"areas" text[] DEFAULT '{}'::text[] NOT NULL,
	"max_offline_days" integer DEFAULT 30 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_pulled_at" timestamp with time zone,
	"sealed_at" timestamp with time zone,
	"revoked_at" timestamp with time zone,
	"revoked_by" text,
	CONSTRAINT "replicas_platform_known" CHECK ("replicas"."platform" IN ('browser')),
	CONSTRAINT "replicas_label_bounded" CHECK (length(btrim("replicas"."label")) BETWEEN 1 AND 80),
	CONSTRAINT "replicas_areas_known" CHECK ("replicas"."areas" <@ ARRAY['00-09', '10-19', '20-29', '30-39', '40-49', '50-59', '60-69', '70-79', '80-89', '90-99']::text[]),
	CONSTRAINT "replicas_offline_days_bounded" CHECK ("replicas"."max_offline_days" BETWEEN 1 AND 90),
	CONSTRAINT "replicas_revoked_together" CHECK (("replicas"."revoked_at" IS NULL) = ("replicas"."revoked_by" IS NULL)),
	CONSTRAINT "replicas_revoked_by_is_identity" CHECK ("replicas"."revoked_by" IS NULL OR "replicas"."revoked_by" ~ '^(?:human:[A-Za-z0-9][A-Za-z0-9_-]*|agent:[a-z0-9][a-z0-9_-]*|agent:[A-Za-z0-9][A-Za-z0-9_-]*/[a-z0-9][a-z0-9-]{0,31}|agent:[A-Za-z0-9][A-Za-z0-9_-]*/[a-z0-9][a-z0-9-]{0,31} as [a-z0-9][a-z0-9_-]* via delegation:[A-Za-z0-9][A-Za-z0-9_-]*)$')
);
--> statement-breakpoint
CREATE TABLE "sync_changes" (
	"seq" bigserial PRIMARY KEY NOT NULL,
	"tx" "xid8" DEFAULT pg_current_xact_id() NOT NULL,
	"table_name" text NOT NULL,
	"row_key" text NOT NULL,
	"jd_area" text,
	"changed_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "sync_changes_table_known" CHECK ("sync_changes"."table_name" IN ('pages', 'tasks', 'task_comments', 'page_comments', 'collections', 'collection_properties', 'jd_categories', 'people')),
	CONSTRAINT "sync_changes_area_form" CHECK ("sync_changes"."jd_area" IS NULL OR "sync_changes"."jd_area" ~ '^([0-9])0-\1[9]$')
);
--> statement-breakpoint
ALTER TABLE "replicas" ADD CONSTRAINT "replicas_person_id_people_id_fk" FOREIGN KEY ("person_id") REFERENCES "public"."people"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "replicas_person" ON "replicas" USING btree ("person_id");--> statement-breakpoint
CREATE INDEX "sync_changes_tx_seq" ON "sync_changes" USING btree ("tx","seq");--> statement-breakpoint
CREATE FUNCTION sync_changes_key(table_name text, row_data jsonb) RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE table_name WHEN 'jd_categories' THEN row_data ->> 'code' ELSE row_data ->> 'id' END
$$;
--> statement-breakpoint
CREATE FUNCTION sync_changes_area(table_name text, row_data jsonb) RETURNS text LANGUAGE sql STABLE AS $$
  SELECT CASE table_name
    WHEN 'task_comments' THEN (SELECT t.jd_area FROM tasks t WHERE t.id = (row_data ->> 'task_id')::uuid)
    WHEN 'page_comments' THEN (SELECT p.jd_area FROM pages p WHERE p.id = (row_data ->> 'page_id')::uuid)
    WHEN 'collection_properties' THEN (SELECT c.jd_area FROM collections c WHERE c.id = (row_data ->> 'collection_id')::uuid)
    ELSE row_data ->> 'jd_area'
  END
$$;
--> statement-breakpoint
CREATE FUNCTION sync_changes_children(table_name text, parent_id uuid) RETURNS TABLE (child_table text, child_key text) LANGUAGE sql STABLE AS $$
  SELECT 'task_comments', c.id::text FROM task_comments c WHERE table_name = 'tasks' AND c.task_id = parent_id
  UNION ALL
  SELECT 'page_comments', c.id::text FROM page_comments c WHERE table_name = 'pages' AND c.page_id = parent_id
  UNION ALL
  SELECT 'collection_properties', p.id::text FROM collection_properties p WHERE table_name = 'collections' AND p.collection_id = parent_id
$$;
--> statement-breakpoint
CREATE FUNCTION sync_changes_record() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  before_key text;
  before_area text;
  after_key text;
  after_area text;
BEGIN
  IF TG_OP <> 'INSERT' THEN
    before_key := sync_changes_key(TG_TABLE_NAME, to_jsonb(OLD));
    before_area := sync_changes_area(TG_TABLE_NAME, to_jsonb(OLD));
    INSERT INTO sync_changes (table_name, row_key, jd_area) VALUES (TG_TABLE_NAME, before_key, before_area);
  END IF;
  IF TG_OP <> 'DELETE' THEN
    after_key := sync_changes_key(TG_TABLE_NAME, to_jsonb(NEW));
    after_area := sync_changes_area(TG_TABLE_NAME, to_jsonb(NEW));
    IF TG_OP = 'INSERT' OR after_key IS DISTINCT FROM before_key OR after_area IS DISTINCT FROM before_area THEN
      INSERT INTO sync_changes (table_name, row_key, jd_area) VALUES (TG_TABLE_NAME, after_key, after_area);
    END IF;
  END IF;
  IF TG_OP = 'UPDATE' AND after_area IS DISTINCT FROM before_area AND TG_TABLE_NAME IN ('pages', 'tasks', 'collections') THEN
    INSERT INTO sync_changes (table_name, row_key, jd_area)
    SELECT child.child_table, child.child_key, moved.jd_area
    FROM sync_changes_children(TG_TABLE_NAME, (after_key)::uuid) AS child
    CROSS JOIN (VALUES (1, before_area), (2, after_area)) AS moved(n, jd_area)
    ORDER BY child.child_table, child.child_key, moved.n;
  END IF;
  RETURN NULL;
END
$$;
--> statement-breakpoint
CREATE TRIGGER pages_sync_changes AFTER INSERT OR UPDATE OR DELETE ON pages FOR EACH ROW EXECUTE FUNCTION sync_changes_record();
--> statement-breakpoint
CREATE TRIGGER tasks_sync_changes AFTER INSERT OR UPDATE OR DELETE ON tasks FOR EACH ROW EXECUTE FUNCTION sync_changes_record();
--> statement-breakpoint
CREATE TRIGGER task_comments_sync_changes AFTER INSERT OR UPDATE OR DELETE ON task_comments FOR EACH ROW EXECUTE FUNCTION sync_changes_record();
--> statement-breakpoint
CREATE TRIGGER page_comments_sync_changes AFTER INSERT OR UPDATE OR DELETE ON page_comments FOR EACH ROW EXECUTE FUNCTION sync_changes_record();
--> statement-breakpoint
CREATE TRIGGER collections_sync_changes AFTER INSERT OR UPDATE OR DELETE ON collections FOR EACH ROW EXECUTE FUNCTION sync_changes_record();
--> statement-breakpoint
CREATE TRIGGER collection_properties_sync_changes AFTER INSERT OR UPDATE OR DELETE ON collection_properties FOR EACH ROW EXECUTE FUNCTION sync_changes_record();
--> statement-breakpoint
CREATE TRIGGER jd_categories_sync_changes AFTER INSERT OR UPDATE OR DELETE ON jd_categories FOR EACH ROW EXECUTE FUNCTION sync_changes_record();
--> statement-breakpoint
CREATE TRIGGER people_sync_changes AFTER INSERT OR UPDATE OR DELETE ON people FOR EACH ROW EXECUTE FUNCTION sync_changes_record();
--> statement-breakpoint
GRANT SELECT, INSERT, DELETE ON sync_changes, replicas TO uw_app;
--> statement-breakpoint
GRANT UPDATE ON replicas TO uw_app;
--> statement-breakpoint
GRANT USAGE ON SEQUENCE sync_changes_seq_seq TO uw_app;
--> statement-breakpoint
REVOKE UPDATE, TRUNCATE ON sync_changes FROM PUBLIC, uw_app;
