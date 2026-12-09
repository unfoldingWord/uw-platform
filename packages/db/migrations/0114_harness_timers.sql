CREATE TABLE "harness_timer_items" (
	"item_id" uuid PRIMARY KEY NOT NULL,
	"harness_id" uuid NOT NULL,
	"timer_id" uuid NOT NULL,
	"persona" text NOT NULL,
	"slot" timestamp with time zone NOT NULL,
	CONSTRAINT "harness_timer_items_persona_form" CHECK ("harness_timer_items"."persona" ~ '^agent:[a-z0-9][a-z0-9_-]*$')
);
--> statement-breakpoint
CREATE TABLE "harness_timers" (
	"id" uuid PRIMARY KEY NOT NULL,
	"harness_id" uuid NOT NULL,
	"persona" text NOT NULL,
	"every" text NOT NULL,
	"at_minute" integer NOT NULL,
	"weekday" integer,
	"month_day" integer,
	"title" text NOT NULL,
	"input_page_id" uuid,
	"next_run_at" timestamp with time zone NOT NULL,
	"last_slot" timestamp with time zone,
	"last_item_id" uuid,
	"set_by" uuid NOT NULL,
	"set_at" timestamp with time zone NOT NULL,
	"cleared_at" timestamp with time zone,
	CONSTRAINT "harness_timers_persona_form" CHECK ("harness_timers"."persona" ~ '^agent:[a-z0-9][a-z0-9_-]*$'),
	CONSTRAINT "harness_timers_every_known" CHECK ("harness_timers"."every" IN ('day', 'week', 'month')),
	CONSTRAINT "harness_timers_at_minute_in_day" CHECK ("harness_timers"."at_minute" BETWEEN 0 AND 1439),
	CONSTRAINT "harness_timers_weekday_for_week" CHECK (("harness_timers"."every" = 'week') = ("harness_timers"."weekday" IS NOT NULL) AND ("harness_timers"."weekday" IS NULL OR "harness_timers"."weekday" BETWEEN 0 AND 6)),
	CONSTRAINT "harness_timers_month_day_for_month" CHECK (("harness_timers"."every" = 'month') = ("harness_timers"."month_day" IS NOT NULL) AND ("harness_timers"."month_day" IS NULL OR "harness_timers"."month_day" BETWEEN 1 AND 28)),
	CONSTRAINT "harness_timers_title_length" CHECK (char_length("harness_timers"."title") BETWEEN 1 AND 200)
);
--> statement-breakpoint
ALTER TABLE "harness_events" DROP CONSTRAINT "harness_events_name_known";--> statement-breakpoint
ALTER TABLE "command_requests" DROP CONSTRAINT "command_requests_command_known";--> statement-breakpoint
ALTER TABLE "harness_timer_items" ADD CONSTRAINT "harness_timer_items_harness_id_harnesses_id_fk" FOREIGN KEY ("harness_id") REFERENCES "public"."harnesses"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "harness_timer_items" ADD CONSTRAINT "harness_timer_items_timer_id_harness_timers_id_fk" FOREIGN KEY ("timer_id") REFERENCES "public"."harness_timers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "harness_timers" ADD CONSTRAINT "harness_timers_harness_id_harnesses_id_fk" FOREIGN KEY ("harness_id") REFERENCES "public"."harnesses"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "harness_timers" ADD CONSTRAINT "harness_timers_input_page_id_pages_id_fk" FOREIGN KEY ("input_page_id") REFERENCES "public"."pages"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "harness_timers" ADD CONSTRAINT "harness_timers_set_by_people_id_fk" FOREIGN KEY ("set_by") REFERENCES "public"."people"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "harness_timer_items_persona" ON "harness_timer_items" USING btree ("harness_id","persona","slot");--> statement-breakpoint
CREATE UNIQUE INDEX "harness_timers_one_live_per_persona" ON "harness_timers" USING btree ("harness_id","persona") WHERE "harness_timers"."cleared_at" IS NULL;--> statement-breakpoint
CREATE INDEX "harness_timers_due" ON "harness_timers" USING btree ("next_run_at","id") WHERE "harness_timers"."cleared_at" IS NULL;--> statement-breakpoint
CREATE INDEX "harness_timers_harness" ON "harness_timers" USING btree ("harness_id");--> statement-breakpoint
ALTER TABLE "harness_events" ADD CONSTRAINT "harness_events_name_known" CHECK ("harness_events"."name" IN ('item_created', 'item_claimed', 'item_released', 'item_reordered', 'lease_renewed', 'lease_expired', 'branch_abandoned', 'branch_adopted', 'stage_advanced', 'loop_edge_taken', 'premise_held', 'premise_verified', 'plan_attached', 'risk_derived', 'label_removed', 'run_started', 'run_step_recorded', 'run_failed', 'run_hibernated', 'run_resumed', 'run_stopped', 'run_completed', 'run_prompted', 'submitted_to_gate', 'checks_passed', 'checks_failed', 'gate_approved', 'gate_rejected', 'gate_taken_over', 'gate_overridden', 'gate_refused_to_agent', 'ship_refused', 'connector_succeeded', 'connector_refused', 'delegation_granted', 'delegation_revoked', 'delegation_lapsed', 'delegation_required', 'stage_edit_refused', 'stage_edited', 'stage_removed', 'workflow_draft_opened', 'workflow_draft_saved', 'workflow_draft_taken_over', 'workflow_draft_discarded', 'workflow_published', 'template_activated', 'harness_paused', 'harness_resumed', 'hosted_builder_set', 'workflow_budget_set', 'timer_set', 'timer_cleared', 'timer_fired', 'timer_missed', 'budget_refused', 'learning_attached', 'nothing_learned', 'comment_recorded', 'zulip_topic_linked', 'breaker_holding', 'breaker_pausing', 'breaker_open', 'persona_activation_failed', 'persona_activated', 'measurement_recorded', 'handed_to_person', 'review_verdict_recorded', 'shadow_verdict', 'shadow_lifted', 'shadow_turned_on', 'freeze_changed', 'finding_refuted', 'delegated_merge', 'delegated_exit_claimed', 'fix_claimed', 'fix_claim_set', 'title_set', 'epic_enqueued', 'done_when_missing', 'silence_alarm', 'template_changed', 'assistant_customised', 'assistant_request_recorded', 'assistant_turn_started', 'assistant_turn_refused', 'assistant_turn_finished', 'assistant_effect_started', 'assistant_effect_done', 'assistant_effect_failed', 'assistant_reminder_set', 'assistant_reminder_cancelled', 'assistant_reminder_fired', 'assistant_reminder_undelivered', 'assistant_pairing_started', 'assistant_paired', 'assistant_pairing_refused', 'assistant_budget_set', 'assistant_hold_placed', 'assistant_hold_released', 'assistant_enabled', 'assistant_disabled', 'assistant_provisioned', 'assistant_provisioning_failed', 'assistant_deleted', 'assistant_effect_undone', 'assistant_history_redacted', 'assistant_mail_declined', 'assistant_proposal_drafted', 'assistant_proposal_decided', 'assistant_proposal_expired', 'assistant_research_used'));--> statement-breakpoint
ALTER TABLE "command_requests" ADD CONSTRAINT "command_requests_command_known" CHECK ("command_requests"."command" IN ('kickstart', 'enqueue', 'import', 'reorder', 'claim', 'release', 'submit_to_gate', 'approve', 'reject', 'take_over', 'override', 'prompt_run', 'stop_run', 'pause', 'resume', 'tweak_package', 'schedule_regular_tweak', 'revoke_delegation', 'recover_connectors', 'activate_template', 'open_workflow_draft', 'save_workflow_draft', 'take_over_workflow_draft', 'discard_workflow_draft', 'publish_workflow_draft', 'set_hosted_builder', 'activate_persona', 'record_measurement', 'set_shadow', 'set_freeze', 'set_stage_rules', 'add_stage_instructions', 'decide_gates', 'refute_finding', 'set_fix_claim', 'set_title', 'enqueue_epic', 'change_template', 'set_workflow_budget', 'set_dispatch_allowed', 'set_timer', 'clear_timer', 'create_stage', 'update_stage', 'reorder_stages', 'remove_stage'));