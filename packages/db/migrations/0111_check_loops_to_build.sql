UPDATE "harness_stages"
SET "feeds" = ARRAY['build']::text[]
FROM "harnesses"
WHERE "harnesses"."id" = "harness_stages"."harness_id"
	AND "harnesses"."template" = 'software'
	AND "harness_stages"."key" = 'check'
	AND "harness_stages"."feeds" = '{}'::text[]
	AND EXISTS (
		SELECT 1 FROM "harness_stages" AS "target"
		WHERE "target"."harness_id" = "harness_stages"."harness_id"
			AND "target"."key" = 'build'
			AND "target"."position" < "harness_stages"."position"
	)
	AND NOT EXISTS (
		SELECT 1 FROM "harness_events" AS "edit"
		WHERE "edit"."harness_id" = "harness_stages"."harness_id"
			AND "edit"."name" = 'stage_edited'
			AND "edit"."evidence"->>'stageId' = "harness_stages"."id"::text
	);
