import { z } from 'zod';
import type { ErrorReason } from './outcomes.ts';
import { zulipTopicSchema } from './zulip.ts';

export const ASSISTED_LINK_APPLY_BP = 8500;
export const ASSISTED_LINK_FLOOR_BP = 5000;
export const MAX_RECORDING_BYTES = 4_294_967_296;
export const LINK_WHY_LIMIT = 300;
export const ORIGIN_EXCERPT_LIMIT = 300;

export const chatCommandWords = ['task', 'intake', 'idea', 'decision', 'action', 'help'] as const;
export const chatFilingOutcomes = ['filed', 'captured', 'review_set', 'refused'] as const;
export const chatRefusalReasons = [
  'sender_unknown',
  'not_permitted',
  'topic_not_linked',
  'channel_not_mapped',
  'capture_no_anchor',
  'page_not_found',
] as const satisfies readonly ErrorReason[];
export const taskOriginKinds = ['chat', 'meeting', 'agent'] as const;
export const meetingLinkStates = ['pending', 'applied', 'accepted', 'rejected', 'undone'] as const;
export const recordingStates = [
  'pending',
  'copying',
  'stored',
  'too_large',
  'failed',
  'not_wired',
] as const;
export const recordingFileKinds = ['video', 'audio'] as const;
export const conversationVias = ['web', 'mcp', 'zulip'] as const;
export const calendarSyncOutcomes = [
  'ok',
  'refused',
  'unreachable',
  'token_expired',
  'not_wired',
] as const;
export const calendarPausedReasons = ['watch_paused'] as const;
export const calendarEventStatuses = ['confirmed', 'tentative', 'cancelled'] as const;
export const attendeeResponses = ['needs_action', 'declined', 'tentative', 'accepted'] as const;
export const channelCheckOutcomes = [
  'in_step',
  'drift',
  'not_mapped',
  'channel_unreadable',
  'zulip_unreachable',
  'not_wired',
] as const;
export const entityJoins = [
  'created',
  'calendar_source',
  'series',
  'agenda_link',
  'topic_link',
  'assisted',
  'person',
  'none',
] as const;
export const calendarCreates = ['not_asked', 'created', 'failed', 'not_wired'] as const;
export const intakeKinds = ['request', 'idea'] as const;
export const intakeFiledVias = ['chat', 'web', 'mcp'] as const;

export const chatCommandWordSchema = z.enum(chatCommandWords);
export const chatFilingOutcomeSchema = z.enum(chatFilingOutcomes);
export const taskOriginSchema = z.enum(taskOriginKinds);
export const meetingLinkStateSchema = z.enum(meetingLinkStates);
export const recordingStateSchema = z.enum(recordingStates);
export const recordingFileKindSchema = z.enum(recordingFileKinds);
export const conversationViaSchema = z.enum(conversationVias);
export const calendarSyncOutcomeSchema = z.enum(calendarSyncOutcomes);
export const calendarEventStatusSchema = z.enum(calendarEventStatuses);
export const attendeeResponseSchema = z.enum(attendeeResponses);
export const channelCheckOutcomeSchema = z.enum(channelCheckOutcomes);
export const entityJoinSchema = z.enum(entityJoins);
export const calendarCreateSchema = z.enum(calendarCreates);
export const intakeKindSchema = z.enum(intakeKinds);
export const intakeFiledViaSchema = z.enum(intakeFiledVias);

export const pageTopicSchema = zulipTopicSchema.refine(
  (value) => !value.includes('/'),
  'a page topic has no slash',
);

export const intakeFrontmatterSchema = z.strictObject({
  kind: intakeKindSchema.default('request'),
  filedVia: intakeFiledViaSchema,
  entity: z.uuid().nullable().default(null),
  topic: pageTopicSchema.nullable().default(null),
});

export type ChatCommandWord = z.infer<typeof chatCommandWordSchema>;
export type ChatFilingOutcome = z.infer<typeof chatFilingOutcomeSchema>;
export type TaskOrigin = z.infer<typeof taskOriginSchema>;
export type MeetingLinkState = z.infer<typeof meetingLinkStateSchema>;
export type RecordingState = z.infer<typeof recordingStateSchema>;
export type RecordingFileKind = z.infer<typeof recordingFileKindSchema>;
export type ConversationVia = z.infer<typeof conversationViaSchema>;
export type CalendarSyncOutcome = z.infer<typeof calendarSyncOutcomeSchema>;
export type CalendarEventStatus = z.infer<typeof calendarEventStatusSchema>;
export type AttendeeResponse = z.infer<typeof attendeeResponseSchema>;
export type ChannelCheckOutcome = z.infer<typeof channelCheckOutcomeSchema>;
export type EntityJoin = z.infer<typeof entityJoinSchema>;
export type CalendarCreate = z.infer<typeof calendarCreateSchema>;
export type IntakeKind = z.infer<typeof intakeKindSchema>;
export type IntakeFrontmatter = z.infer<typeof intakeFrontmatterSchema>;
