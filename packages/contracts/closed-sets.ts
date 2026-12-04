import { z } from 'zod';

export const connectorSchema = z.enum(['none', 'merge', 'deploy', 'publish', 'send', 'post']);
export const exitGateSchema = z.enum(['none', 'checks', 'human_approval']);
export const agentPickupSchema = z.enum(['none', 'allowed', 'auto']);
export const riskTierSchema = z.enum(['low', 'standard', 'high']);
export const delegableTierSchema = z.enum(['low', 'standard']);
export const riskDomainSchema = z.enum(['ledger', 'acl', 'infra', 'migration']);
export const riskDomainsSchema = z
  .array(riskDomainSchema)
  .refine((domains) => new Set(domains).size === domains.length, 'risk domains are a set');
export const evidenceLabelSchema = z.enum(['observed', 'confirmed', 'inferred', 'assumed']);
export const ledgerLabelSchema = z.enum([
  'observed',
  'confirmed',
  'inferred',
  'assumed',
  'unknown',
]);
export const ledgerHoldSchema = z.enum([
  'ledger_missing',
  'unknown_entry',
  'cited_page_missing',
  'cited_page_retired',
  'cited_page_unreadable',
  'cited_item_missing',
  'cited_item_unreadable',
  'ledger_unreadable',
  'ledger_empty',
]);
export const roleSchema = z.enum(['admin', 'editor', 'viewer']);
export const scopeSchema = z.enum(['org', 'jd_area']);
export const classificationSchema = z.enum(['public', 'internal', 'restricted', 'sensitive']);
export const offlineEligibilitySchema = z.enum(['sync', 'cache_readonly', 'never']);
export const runShapeSchema = z.enum(['workflow-run', 'external-run']);
export const engineSchema = z.enum([
  'claude-messages',
  'claude-code-sandbox',
  'claude-managed-agent',
  'codex-sandbox',
  'external',
  'openrouter-messages',
]);
export const costBasisSchema = z.enum(['metered', 'subscription']);
export const capabilityWordSchema = z.enum([
  'none',
  'iterate',
  'build',
  'review',
  'merge',
  'fix',
  'assist',
]);
export const intakeViaSchema = z.enum(['import', 'kickstart', 'enqueue_epic']);
export const findingWeightSchema = z.enum(['real', 'plausible', 'theoretical']);
export const approveAtSchema = z.enum(['zero_findings', 'no_real_or_plausible']);
export const learningSourceSchema = z.enum(['platform', 'external']);
export const learningKindSchema = z.enum(['lesson', 'post_mortem', 'audit_finding', 'pivot']);
export const learningTierSchema = z.enum(['item', 'stage', 'area']);

export const untrustedSourceSchema = z.enum([
  'pr_diff',
  'issue_body',
  'review_comment',
  'page_from_agent',
  'pr_title',
  'chat_quote',
  'calendar_event',
  'email_forwarded',
  'email_attachment',
  'meeting_transcript',
  'web_page',
  'search_result',
  'flight_offer',
  'transcript',
  'chat_message',
  'calendar_text',
]);
export const gateDecisionSchema = z.enum(['approve', 'reject', 'take_over', 'override']);
export const personStatusSchema = z.enum(['active', 'pending', 'disabled']);
export const principalKindSchema = z.enum(['person', 'agent']);
export const wakeReasonSchema = z.enum([
  'gate_waiting',
  'delegation_lapsed',
  'run_failed',
  'stage_advanced',
  'handed_to_person',
  'delegated_merge',
  'silence_alarm',
  'proposal_waiting',
  'assistant_refused',
]);
export const liveScreenSchema = z.enum([
  'home',
  'queues',
  'flow',
  'board',
  'gates',
  'item',
  'runs',
]);

export type IntakeVia = z.infer<typeof intakeViaSchema>;
export type Connector = z.infer<typeof connectorSchema>;
export type ExitGate = z.infer<typeof exitGateSchema>;
export type AgentPickup = z.infer<typeof agentPickupSchema>;
export type RiskTier = z.infer<typeof riskTierSchema>;
export type DelegableTier = z.infer<typeof delegableTierSchema>;
export type RiskDomain = z.infer<typeof riskDomainSchema>;
export type RiskDomains = z.infer<typeof riskDomainsSchema>;
export type EvidenceLabel = z.infer<typeof evidenceLabelSchema>;
export type LedgerLabel = z.infer<typeof ledgerLabelSchema>;
export type LedgerHold = z.infer<typeof ledgerHoldSchema>;
export type Role = z.infer<typeof roleSchema>;
export type Scope = z.infer<typeof scopeSchema>;
export type Classification = z.infer<typeof classificationSchema>;
export type OfflineEligibility = z.infer<typeof offlineEligibilitySchema>;
export type RunShape = z.infer<typeof runShapeSchema>;
export type Engine = z.infer<typeof engineSchema>;
export type CostBasis = z.infer<typeof costBasisSchema>;
export type CapabilityWord = z.infer<typeof capabilityWordSchema>;
export type FindingWeight = z.infer<typeof findingWeightSchema>;
export type ApproveAt = z.infer<typeof approveAtSchema>;
export type UntrustedSource = z.infer<typeof untrustedSourceSchema>;
export type LearningSource = z.infer<typeof learningSourceSchema>;
export type LearningKind = z.infer<typeof learningKindSchema>;
export type LearningTier = z.infer<typeof learningTierSchema>;
export type GateDecision = z.infer<typeof gateDecisionSchema>;
export type PersonStatus = z.infer<typeof personStatusSchema>;
export type PrincipalKind = z.infer<typeof principalKindSchema>;
export type WakeReason = z.infer<typeof wakeReasonSchema>;
export type LiveScreen = z.infer<typeof liveScreenSchema>;

export const stageBracketSchema = z.enum([
  'product_package',
  'build_package',
  'deploy_package',
  'iterate',
]);
export const gateStatusSchema = z.enum(['working', 'parked', 'checks_failed', 'done']);
export const branchStateSchema = z.enum(['none', 'active', 'abandoned']);
export const runOutcomeSchema = z.enum(['running', 'hibernated', 'stopped', 'completed', 'failed']);
export const delegationLapseSchema = z.enum(['expired', 'revoked', 'grant_lost']);
export const delegatedHoldSchema = z.enum([
  'shadow',
  'gate_target',
  'delegation_lapsed',
  'delegation_required',
]);

export const taskStatusSchema = z.enum([
  'suggested',
  'open',
  'done',
  'dismissed',
  'backlog',
  'recurring',
  'in_progress',
  'review',
]);
export const taskPrioritySchema = z.enum(['urgent', 'high', 'normal', 'low']);

export type TaskPriority = z.infer<typeof taskPrioritySchema>;
export type TaskStatus = z.infer<typeof taskStatusSchema>;
export type StageBracket = z.infer<typeof stageBracketSchema>;
export type GateStatus = z.infer<typeof gateStatusSchema>;
export type BranchState = z.infer<typeof branchStateSchema>;
export type RunOutcome = z.infer<typeof runOutcomeSchema>;
export type DelegationLapse = z.infer<typeof delegationLapseSchema>;
export type DelegatedHold = z.infer<typeof delegatedHoldSchema>;

export const runHibernationSchema = z.enum(['gate', 'paused', 'breaker']);
export const runStopSchema = z.enum([
  'stopped_by_person',
  'released',
  'lease_expired',
  'delegation_lapsed',
  'gate_wait_expired',
  'taken_over',
]);
export const runFailureSchema = z.enum([
  'retries_exhausted',
  'provider_mismatch',
  'start_failed',
  'turn_limit',
  'engine_refused',
  'finding_weight_missing',
  'checks_not_run_locally',
  'scout_unreadable',
  'review_unreadable',
  'plan_unreadable',
]);
export const runResultSchema = z.enum([
  'submitted',
  'premise_held',
  'decided',
  'review_posted',
  'review_withheld',
  'review_refused',
]);
export const breakerLevelSchema = z.enum(['open', 'holding', 'pausing']);
export const budgetRefusalSchema = z.enum(['persona_budget_spent', 'workflow_budget_spent']);
export const reviewVerdictSchema = z.enum(['approve', 'request_changes']);

export type RunHibernation = z.infer<typeof runHibernationSchema>;
export type RunStop = z.infer<typeof runStopSchema>;
export type RunFailure = z.infer<typeof runFailureSchema>;
export type RunResult = z.infer<typeof runResultSchema>;
export type BreakerLevel = z.infer<typeof breakerLevelSchema>;
export type BudgetRefusal = z.infer<typeof budgetRefusalSchema>;
export type ReviewVerdict = z.infer<typeof reviewVerdictSchema>;
