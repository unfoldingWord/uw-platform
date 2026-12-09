CREATE TEMP TABLE "legacy_titles" ON COMMIT DROP AS
SELECT
	"collection_properties"."id",
	"collection_properties"."collection_id",
	"collection_properties"."key",
	"collection_properties"."classification",
	"collection_properties"."definition",
	'title_' || substr(md5("collection_properties"."id"::text), 1, 12) AS "new_key",
	"collections"."key" AS "collection_key",
	"collections"."row_source"
FROM "collection_properties"
JOIN "collections" ON "collections"."id" = "collection_properties"."collection_id"
WHERE "collection_properties"."type" = 'title'
	AND "collection_properties"."classification" <> 'internal';
--> statement-breakpoint
DO $$
DECLARE
	"changed" text;
BEGIN
	SELECT string_agg("collection_key" || '.' || "key" || ' -> ' || "new_key", ', ' ORDER BY "collection_key")
	INTO "changed"
	FROM "legacy_titles";
	IF "changed" IS NOT NULL THEN
		RAISE NOTICE 'collection titles made internal, their keys kept restricted: %', "changed";
	END IF;
END $$;
--> statement-breakpoint
UPDATE "collection_properties"
SET "key" = "legacy_titles"."new_key",
	"classification" = 'internal',
	"definition" = jsonb_set(
		jsonb_set(
			jsonb_set(
				jsonb_set("collection_properties"."definition", '{key}', to_jsonb("legacy_titles"."new_key")),
				'{source}',
				CASE
					WHEN "legacy_titles"."row_source" = 'pages'
						AND "collection_properties"."definition"->'source'->>'kind' = 'frontmatter'
					THEN '{"kind":"column","column":"title"}'::jsonb
					ELSE "collection_properties"."definition"->'source'
				END
			),
			'{classification}',
			'"internal"'::jsonb
		),
		'{rule}',
		'null'::jsonb
	)
FROM "legacy_titles"
WHERE "collection_properties"."id" = "legacy_titles"."id";
--> statement-breakpoint
INSERT INTO "collection_properties" ("collection_id", "key", "type", "classification", "position", "definition")
SELECT
	"legacy_titles"."collection_id",
	"legacy_titles"."key",
	'text',
	"legacy_titles"."classification",
	(
		SELECT max("collection_properties"."position") + 1
		FROM "collection_properties"
		WHERE "collection_properties"."collection_id" = "legacy_titles"."collection_id"
	),
	jsonb_build_object(
		'key', "legacy_titles"."key",
		'name', left("legacy_titles"."definition"->>'name', 60) || ' (restricted)',
		'config', '{"type":"text"}'::jsonb,
		'source', '{"kind":"frontmatter"}'::jsonb,
		'classification', "legacy_titles"."classification",
		'rule', "legacy_titles"."definition"->'rule',
		'required', false,
		'hide_when_empty', true,
		'section', COALESCE("legacy_titles"."definition"->'section', 'null'::jsonb),
		'description', 'Kept from a title that was restricted before titles became internal.'
	)
FROM "legacy_titles";
