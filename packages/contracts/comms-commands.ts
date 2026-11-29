import { z } from 'zod';
import { jdAreaSchema } from './areas.ts';
import { pageTopicSchema } from './comms.ts';
import { speakerLabelSchema, timeZoneSchema } from './meetings.ts';
import { slugSchema } from './pages.ts';

const day = z.iso.date();
const instant = z.iso.datetime();
const title = z
  .string()
  .max(200)
  .refine((value) => value.trim().length > 0, 'a title is not blank');
const line = z.number().int().min(1);
const command = <const N extends string>(name: N) => ({
  command: z.literal(name),
  requestId: z.uuid(),
});

export const createMeetingCommandSchema = z
  .strictObject({
    ...command('create_meeting'),
    pageId: z.uuid(),
    jdArea: jdAreaSchema,
    title,
    slug: slugSchema,
    entityPageId: z.uuid().nullable(),
    startsAt: instant,
    endsAt: instant,
    timeZone: timeZoneSchema,
    attendeePersonIds: z.array(z.uuid()).max(200),
    guestEmails: z.array(z.email()).max(200),
    calendarSourceId: z.uuid().nullable(),
  })
  .refine((value) => value.endsAt > value.startsAt, 'a meeting ends after it starts');

export const retryCalendarEventCommandSchema = z.strictObject({
  ...command('retry_calendar_event'),
  meetingPageId: z.uuid(),
});

export const setMeetingEntityCommandSchema = z.strictObject({
  ...command('set_meeting_entity'),
  meetingPageId: z.uuid(),
  entityPageId: z.uuid().nullable(),
  applyToSeries: z.boolean(),
});

export const linkTopicCommandSchema = z.strictObject({
  ...command('link_topic'),
  pageId: z.uuid(),
  topic: pageTopicSchema,
});

export const unlinkTopicCommandSchema = z.strictObject({
  ...command('unlink_topic'),
  pageId: z.uuid(),
});

export const decideLinkSuggestionCommandSchema = z.strictObject({
  ...command('decide_link_suggestion'),
  suggestionId: z.uuid(),
  decision: z.enum(['accept', 'reject']),
});

export const undoMeetingLinkCommandSchema = z.strictObject({
  ...command('undo_meeting_link'),
  suggestionId: z.uuid(),
});

export const requestMeetingAssistCommandSchema = z.strictObject({
  ...command('request_meeting_assist'),
  meetingPageId: z.uuid(),
  want: z.enum(['links', 'tasks', 'both']),
});

export const confirmTaskCommandSchema = z.strictObject({
  ...command('confirm_task'),
  taskId: z.uuid(),
});

export const dismissTaskCommandSchema = z.strictObject({
  ...command('dismiss_task'),
  taskId: z.uuid(),
});

export const suggestTaskFromLineCommandSchema = z.strictObject({
  ...command('suggest_task_from_line'),
  transcriptPageId: z.uuid(),
  line,
  title,
  ownerPersonId: z.uuid().nullable(),
  due: day.nullable(),
});

export const captureLineAsDecisionCommandSchema = z.strictObject({
  ...command('capture_line_as_decision'),
  transcriptPageId: z.uuid(),
  line,
});

export const mapSpeakerCommandSchema = z.strictObject({
  ...command('map_speaker'),
  transcriptPageId: z.uuid(),
  label: speakerLabelSchema,
  personId: z.uuid().nullable(),
});

export const watchCalendarCommandSchema = z.strictObject({
  ...command('watch_calendar'),
  googleCalendarId: z.string().min(3).max(254),
  jdArea: jdAreaSchema,
  entityPageId: z.uuid().nullable(),
  label: title,
});

export const unwatchCalendarCommandSchema = z.strictObject({
  ...command('unwatch_calendar'),
  sourceId: z.uuid(),
});

export const attachRecordingCommandSchema = z.strictObject({
  ...command('attach_recording'),
  recordingId: z.uuid(),
  meetingPageId: z.uuid(),
});

export const retryRecordingCopyCommandSchema = z.strictObject({
  ...command('retry_recording_copy'),
  recordingId: z.uuid(),
});

export const checkChannelNowCommandSchema = z.strictObject({
  ...command('check_channel_now'),
  jdArea: jdAreaSchema,
});

export const commsCommandSchemas = {
  create_meeting: createMeetingCommandSchema,
  retry_calendar_event: retryCalendarEventCommandSchema,
  set_meeting_entity: setMeetingEntityCommandSchema,
  link_topic: linkTopicCommandSchema,
  unlink_topic: unlinkTopicCommandSchema,
  decide_link_suggestion: decideLinkSuggestionCommandSchema,
  undo_meeting_link: undoMeetingLinkCommandSchema,
  request_meeting_assist: requestMeetingAssistCommandSchema,
  confirm_task: confirmTaskCommandSchema,
  dismiss_task: dismissTaskCommandSchema,
  suggest_task_from_line: suggestTaskFromLineCommandSchema,
  capture_line_as_decision: captureLineAsDecisionCommandSchema,
  map_speaker: mapSpeakerCommandSchema,
  watch_calendar: watchCalendarCommandSchema,
  unwatch_calendar: unwatchCalendarCommandSchema,
  attach_recording: attachRecordingCommandSchema,
  retry_recording_copy: retryRecordingCopyCommandSchema,
  check_channel_now: checkChannelNowCommandSchema,
} as const;

export type CommsCommandName = keyof typeof commsCommandSchemas;
export type CommsCommand = {
  [N in CommsCommandName]: z.infer<(typeof commsCommandSchemas)[N]>;
}[CommsCommandName];
export type CommsCommandOf<N extends CommsCommandName> = z.infer<(typeof commsCommandSchemas)[N]>;
