ALTER TABLE "personas" ADD COLUMN "activated_version" integer;--> statement-breakpoint
UPDATE "pages" SET "version" = "pages"."version" + 1, "updated_at" = now()
FROM "personas", "page_versions"
WHERE "personas"."page_id" = "pages"."id"
	AND "pages"."type" = 'persona' AND "pages"."status" = 'active'
	AND "page_versions"."page_id" = "pages"."id" AND "page_versions"."version" = "pages"."version"
	AND ("page_versions"."type", "page_versions"."jd_area", "page_versions"."slug", "page_versions"."title", "page_versions"."parent_id", "page_versions"."frontmatter", "page_versions"."body_md", "page_versions"."status")
		IS DISTINCT FROM ("pages"."type", "pages"."jd_area", "pages"."slug", "pages"."title", "pages"."parent_id", "pages"."frontmatter", "pages"."body_md", "pages"."status");--> statement-breakpoint
UPDATE "personas" SET "activated_version" = "pages"."version"
FROM "pages"
WHERE "pages"."id" = "personas"."page_id" AND "pages"."type" = 'persona' AND "pages"."status" = 'active';--> statement-breakpoint
DELETE FROM "personas" WHERE "activated_version" IS NULL;--> statement-breakpoint
INSERT INTO "page_versions" ("page_id", "version", "type", "jd_area", "slug", "title", "parent_id", "frontmatter", "body_md", "status", "edit_source")
SELECT "pages"."id", "pages"."version", "pages"."type", "pages"."jd_area", "pages"."slug", "pages"."title", "pages"."parent_id", "pages"."frontmatter", "pages"."body_md", "pages"."status", 'agent:system'
FROM "personas"
INNER JOIN "pages" ON "pages"."id" = "personas"."page_id"
WHERE NOT EXISTS (
	SELECT 1 FROM "page_versions"
	WHERE "page_versions"."page_id" = "personas"."page_id" AND "page_versions"."version" = "personas"."activated_version"
);--> statement-breakpoint
ALTER TABLE "personas" ALTER COLUMN "activated_version" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "personas" ADD CONSTRAINT "personas_activated_version_positive" CHECK ("personas"."activated_version" >= 1);
