UPDATE "harness_stages"
SET "validators" = CASE "harness_stages"."key"
	WHEN 'scope' THEN ARRAY['premise_holds']::text[]
	WHEN 'plan' THEN ARRAY['plan_attached']::text[]
	WHEN 'build' THEN ARRAY['pull_request_declared']::text[]
	WHEN 'check' THEN ARRAY['checks_green', 'reviewer_approved_head']::text[]
END
FROM "harnesses"
WHERE "harnesses"."id" = "harness_stages"."harness_id"
	AND "harnesses"."template" = 'software'
	AND "harness_stages"."key" IN ('scope', 'plan', 'build', 'check')
	AND "harness_stages"."exit_gate" = 'checks'
	AND "harness_stages"."validators" = '{}'::text[];
