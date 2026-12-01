CREATE TABLE "task_comments" (
	"id" uuid PRIMARY KEY NOT NULL,
	"task_id" uuid NOT NULL,
	"author" text NOT NULL,
	"body_md" text NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	CONSTRAINT "task_comments_author_is_identity" CHECK ("task_comments"."author" ~ '^(?:human:[A-Za-z0-9][A-Za-z0-9_-]*|agent:[a-z0-9][a-z0-9_-]*|agent:[A-Za-z0-9][A-Za-z0-9_-]*/[a-z0-9][a-z0-9-]{0,31}|agent:[A-Za-z0-9][A-Za-z0-9_-]*/[a-z0-9][a-z0-9-]{0,31} as [a-z0-9][a-z0-9_-]* via delegation:[A-Za-z0-9][A-Za-z0-9_-]*)$'),
	CONSTRAINT "task_comments_body_bounded" CHECK (length(btrim("task_comments"."body_md")) BETWEEN 1 AND 10000)
);
--> statement-breakpoint
CREATE TABLE "task_files" (
	"id" uuid PRIMARY KEY NOT NULL,
	"task_id" uuid NOT NULL,
	"name" text NOT NULL,
	"content_type" text NOT NULL,
	"size" integer NOT NULL,
	"sha256" text NOT NULL,
	"uploaded_by" text NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	CONSTRAINT "task_files_size_bounded" CHECK ("task_files"."size" BETWEEN 1 AND 20971520),
	CONSTRAINT "task_files_name_bounded" CHECK (length(btrim("task_files"."name")) BETWEEN 1 AND 200),
	CONSTRAINT "task_files_sha256_form" CHECK ("task_files"."sha256" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "task_files_uploaded_by_is_identity" CHECK ("task_files"."uploaded_by" ~ '^(?:human:[A-Za-z0-9][A-Za-z0-9_-]*|agent:[a-z0-9][a-z0-9_-]*|agent:[A-Za-z0-9][A-Za-z0-9_-]*/[a-z0-9][a-z0-9-]{0,31}|agent:[A-Za-z0-9][A-Za-z0-9_-]*/[a-z0-9][a-z0-9-]{0,31} as [a-z0-9][a-z0-9_-]* via delegation:[A-Za-z0-9][A-Za-z0-9_-]*)$')
);
--> statement-breakpoint
ALTER TABLE "collection_properties" DROP CONSTRAINT "collection_properties_type_known";--> statement-breakpoint
ALTER TABLE "collection_requests" DROP CONSTRAINT "collection_requests_command_known";--> statement-breakpoint
ALTER TABLE "task_comments" ADD CONSTRAINT "task_comments_task_id_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "public"."tasks"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task_files" ADD CONSTRAINT "task_files_task_id_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "public"."tasks"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "task_comments_task" ON "task_comments" USING btree ("task_id","created_at");--> statement-breakpoint
CREATE INDEX "task_files_task" ON "task_files" USING btree ("task_id","created_at");--> statement-breakpoint
ALTER TABLE "collection_properties" ADD CONSTRAINT "collection_properties_type_known" CHECK ("collection_properties"."type" IN ('title', 'text', 'number', 'select', 'multi_select', 'status', 'person', 'date', 'date_range', 'url', 'email', 'phone', 'checkbox', 'files', 'area', 'relation', 'rollup', 'computed', 'read_through', 'created_time', 'created_by', 'edited_time', 'edited_by', 'completed_time'));--> statement-breakpoint
ALTER TABLE "collection_requests" ADD CONSTRAINT "collection_requests_command_known" CHECK ("collection_requests"."command" IN ('create_collection', 'update_collection', 'add_property', 'update_property', 'change_property_type', 'remove_property', 'create_row', 'set_property', 'move_card', 'save_view', 'delete_view', 'save_template', 'comment_task', 'check_task_item'));--> statement-breakpoint
UPDATE "collection_properties" AS "cp" SET "type" = 'area', "definition" = jsonb_set("cp"."definition", '{config}', '{"type":"area"}'::jsonb) FROM "collections" AS "c" WHERE "c"."id" = "cp"."collection_id" AND "c"."row_source" = 'tasks' AND "cp"."type" = 'text' AND "cp"."definition" -> 'source' ->> 'column' = 'jd_area';
