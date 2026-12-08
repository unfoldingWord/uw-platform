DO $$
DECLARE
	"changed" text;
BEGIN
	SELECT string_agg("collections"."key" || '.' || "collection_properties"."key", ', ' ORDER BY "collections"."key")
	INTO "changed"
	FROM "collection_properties"
	JOIN "collections" ON "collections"."id" = "collection_properties"."collection_id"
	WHERE "collection_properties"."type" = 'title'
		AND "collection_properties"."classification" <> 'internal';
	IF "changed" IS NOT NULL THEN
		RAISE NOTICE 'collection titles made internal: %', "changed";
	END IF;
END $$;
--> statement-breakpoint
UPDATE "collection_properties"
SET "classification" = 'internal',
	"definition" = jsonb_set(
		jsonb_set("definition", '{classification}', '"internal"'::jsonb),
		'{rule}',
		'null'::jsonb
	)
WHERE "type" = 'title'
	AND "classification" <> 'internal';
