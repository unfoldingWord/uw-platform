import { z } from 'zod';
import { jdAreaSchema } from './areas.ts';
import {
  conversationViaSchema,
  intakeKindSchema,
  LINK_WHY_LIMIT,
  meetingLinkStateSchema,
  recordingStateSchema,
  taskOriginSchema,
} from './comms.ts';
import { taskStatusSchema } from './closed-sets.ts';
import { identitySchema } from './identity.ts';

const instant = z.iso.datetime();
const day = z.iso.date();
const title = z
  .string()
  .max(200)
  .refine((value) => value.trim().length > 0, 'a title is not blank');

export const meetingSummarySchema = z.strictObject({
  pageId: z.uuid(),
  title: z.string().min(1),
  startsAt: instant,
  endsAt: instant,
  jdArea: jdAreaSchema,
  entityPageId: z.uuid().nullable(),
  recordingState: recordingStateSchema.nullable(),
  transcriptPageId: z.uuid().nullable(),
});

export const listMeetingsInputSchema = z.strictObject({
  jdArea: jdAreaSchema.nullable().default(null),
  entityPageId: z.uuid().nullable().default(null),
  from: instant,
  to: instant,
  limit: z.number().int().min(1).max(100).default(50),
});

const attendeeShownSchema = z.union([
  z.strictObject({ personId: z.uuid() }),
  z.strictObject({ external: z.literal(true) }),
]);

export const meetingRecordSchema = z.strictObject({
  pageId: z.uuid(),
  title: z.string().min(1),
  jdArea: jdAreaSchema,
  startsAt: instant,
  endsAt: instant,
  timeZone: z.string().min(1).nullable(),
  organizerPersonId: z.uuid().nullable(),
  attendees: z.array(attendeeShownSchema),
  entityPageId: z.uuid().nullable(),
  calendarSummary: z.string().nullable(),
  recording: z.strictObject({ state: recordingStateSchema }).nullable(),
  transcriptPageId: z.uuid().nullable(),
  decisions: z.array(z.string()),
  tasks: z.array(
    z.strictObject({
      taskId: z.uuid(),
      status: taskStatusSchema,
      origin: taskOriginSchema.nullable(),
      line: z.number().int().min(1).nullable(),
    }),
  ),
  links: z.array(
    z.strictObject({
      entityPageId: z.uuid(),
      state: meetingLinkStateSchema,
      why: z.string(),
    }),
  ),
});

export const transcriptLineSchema = z.strictObject({
  n: z.number().int().min(1),
  speaker: z.string(),
  at: z.string().regex(/^\d{2}:\d{2}:\d{2}$/),
  text: z.string(),
});

export const conversationTurnSchema = z.strictObject({
  id: z.uuid(),
  author: identitySchema,
  via: conversationViaSchema,
  bodyMd: z.string(),
  at: instant,
});

export type MeetingSummary = z.infer<typeof meetingSummarySchema>;
export type ListMeetingsInput = z.infer<typeof listMeetingsInputSchema>;
export type MeetingRecord = z.infer<typeof meetingRecordSchema>;
export type TranscriptLine = z.infer<typeof transcriptLineSchema>;
export type ConversationTurn = z.infer<typeof conversationTurnSchema>;

export const commsVerbIo = {
  list_meetings: {
    input: listMeetingsInputSchema,
    output: z.strictObject({ meetings: z.array(meetingSummarySchema) }),
  },
  read_meeting: {
    input: z.strictObject({ pageId: z.uuid() }),
    output: z.strictObject({ meeting: meetingRecordSchema }),
  },
  read_transcript: {
    input: z.strictObject({
      pageId: z.uuid(),
      fromLine: z.number().int().min(0).default(0),
      limit: z.number().int().min(1).max(500).default(200),
    }),
    output: z.strictObject({
      lines: z.array(transcriptLineSchema),
      total: z.number().int().min(0),
    }),
  },
  suggest_meeting_link: {
    input: z.strictObject({
      meetingPageId: z.uuid(),
      entityPageId: z.uuid(),
      why: z.string().trim().min(1).max(LINK_WHY_LIMIT),
    }),
    output: z.strictObject({ suggestionId: z.uuid(), state: z.literal('pending') }),
  },
  suggest_meeting_task: {
    input: z.strictObject({
      meetingPageId: z.uuid(),
      title,
      ownerPersonId: z.uuid().nullable(),
      line: z.number().int().min(1).nullable(),
      due: day.nullable(),
    }),
    output: z.strictObject({ taskId: z.uuid(), status: z.literal('suggested') }),
  },
  file_intake: {
    input: z.strictObject({
      jdArea: jdAreaSchema,
      kind: intakeKindSchema,
      title,
      bodyMd: z.string().max(100_000),
      entityPageId: z.uuid().nullable(),
    }),
    output: z.strictObject({ pageId: z.uuid(), status: z.literal('suggested') }),
  },
  read_conversation: {
    input: z.strictObject({
      pageId: z.uuid(),
      after: z.string().min(1).max(200).nullable().default(null),
      limit: z.number().int().min(1).max(100).default(50),
    }),
    output: z.strictObject({
      turns: z.array(conversationTurnSchema),
      next: z.string().nullable(),
    }),
  },
  add_to_conversation: {
    input: z.strictObject({ pageId: z.uuid(), bodyMd: z.string().trim().min(1).max(10_000) }),
    output: z.strictObject({ turnId: z.uuid() }),
  },
} as const;
