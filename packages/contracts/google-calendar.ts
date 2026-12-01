import { z } from 'zod';
import { calendarEventStatusSchema } from './comms.ts';

export const googleResourceStates = ['sync', 'exists', 'not_exists'] as const;
export const googleResourceStateSchema = z.enum(googleResourceStates);

export const googleCalendarNotificationSchema = z.strictObject({
  channelId: z.string().min(1).max(200),
  resourceId: z.string().min(1).max(200),
  resourceState: googleResourceStateSchema,
  messageNumber: z.string().regex(/^\d{1,20}$/, 'a message number'),
});

const when = z.object({
  dateTime: z.string().max(40).optional(),
  date: z.string().max(10).optional(),
  timeZone: z.string().max(64).optional(),
});

export const googleCalendarEventSchema = z.object({
  id: z.string().min(1).max(1024),
  status: calendarEventStatusSchema,
  etag: z.string().max(200).optional(),
  iCalUID: z.string().max(1024).optional(),
  recurringEventId: z.string().max(1024).optional(),
  htmlLink: z.string().max(2000).optional(),
  updated: z.string().max(40).optional(),
  summary: z.string().max(2000).optional(),
  description: z.string().max(100_000).optional(),
  location: z.string().max(2000).optional(),
  visibility: z.string().max(40).optional(),
  organizer: z.object({ email: z.string().max(254).optional() }).optional(),
  start: when.optional(),
  end: when.optional(),
  attendees: z
    .array(
      z.object({
        email: z.string().max(254),
        responseStatus: z.string().max(40).optional(),
      }),
    )
    .max(500)
    .optional(),
  conferenceData: z
    .object({
      entryPoints: z.array(z.object({ uri: z.string().max(2000).optional() })).optional(),
    })
    .optional(),
  extendedProperties: z.object({ private: z.record(z.string(), z.string()).optional() }).optional(),
});

export const googleEventsPageSchema = z.object({
  items: z.array(googleCalendarEventSchema).default([]),
  nextPageToken: z.string().max(2000).optional(),
  nextSyncToken: z.string().max(2000).optional(),
});

export type GoogleResourceState = z.infer<typeof googleResourceStateSchema>;
export type GoogleCalendarNotification = z.infer<typeof googleCalendarNotificationSchema>;
export type GoogleCalendarEvent = z.infer<typeof googleCalendarEventSchema>;
export type GoogleEventsPage = z.infer<typeof googleEventsPageSchema>;
