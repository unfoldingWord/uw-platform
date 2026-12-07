import { z } from 'zod';
import { LINK_WHY_LIMIT } from './comms.ts';

const distinct = <T>(values: readonly T[]) => new Set(values).size === values.length;

export const timeZoneSchema = z
  .string()
  .min(1)
  .max(64)
  .regex(/^[A-Za-z][A-Za-z0-9_+/-]*$/, 'an IANA time zone name')
  .refine((value) => !value.endsWith('/') && !value.includes('//'), 'an IANA time zone name');

export const speakerLabelSchema = z
  .string()
  .max(120)
  .refine((value) => value.trim() === value && value.length > 0, 'a trimmed speaker label');

export const meetingFrontmatterSchema = z.strictObject({
  timeZone: timeZoneSchema.nullable().default(null),
});

export const transcriptSpeakerSchema = z.strictObject({
  label: speakerLabelSchema,
  personId: z.uuid().nullable(),
});

export const transcriptFrontmatterSchema = z.strictObject({
  meeting: z.uuid(),
  source: z.literal('zoom'),
  sourceId: z.string().min(1).max(200),
  recordedAt: z.iso.datetime(),
  durationSeconds: z.number().int().min(0),
  language: z.string().min(2).max(35).nullable().default(null),
  speakers: z
    .array(transcriptSpeakerSchema)
    .max(200)
    .refine((speakers) => distinct(speakers.map((speaker) => speaker.label)), 'each label once')
    .default([]),
});

export const assistLinkSchema = z.strictObject({
  entityPageId: z.uuid(),
  confidenceBp: z.number().int().min(0).max(10_000),
  why: z.string().min(1).max(LINK_WHY_LIMIT),
});

export const assistActionSchema = z.strictObject({
  title: z.string().min(1).max(200),
  ownerName: z.string().min(1).max(200).nullable(),
  line: z.number().int().min(1),
  due: z.string().max(40).nullable(),
});

export const assistReplySchema = z.strictObject({
  links: z.array(assistLinkSchema).max(20).default([]),
  actions: z.array(assistActionSchema).max(50).default([]),
});

export type MeetingFrontmatter = z.infer<typeof meetingFrontmatterSchema>;
export type TranscriptSpeaker = z.infer<typeof transcriptSpeakerSchema>;
export type TranscriptFrontmatter = z.infer<typeof transcriptFrontmatterSchema>;
export type AssistLink = z.infer<typeof assistLinkSchema>;
export type AssistAction = z.infer<typeof assistActionSchema>;
export type AssistReply = z.infer<typeof assistReplySchema>;
