import { commsCommandSchemas } from '@uw/contracts';
import { zonedClockInstant } from '@uw/core/dates';
import type { ZodType } from 'zod';

type Given = ReadonlyMap<string, string>;
type Shape = (given: Given) => Readonly<Record<string, unknown>>;

const SLUG_LIMIT = 120;
const ATTENDEES = 'attendeePersonIds.';

function given(raw: string | undefined): string | null {
  const trimmed = raw?.trim() ?? '';
  return trimmed === '' ? null : trimmed;
}

function lineOf(raw: string | undefined): number | null {
  const text = given(raw);
  return text === null || !/^\d{1,6}$/.test(text) ? null : Number(text);
}

function emailsOf(raw: string | undefined): string[] {
  return (raw ?? '')
    .split(',')
    .map((email) => email.trim())
    .filter((email) => email !== '');
}

function listed(fields: Given, prefix: string): string[] {
  return [...fields.entries()]
    .filter(([name, value]) => name.startsWith(prefix) && value !== '')
    .map(([, value]) => value);
}

function slugOf(date: string, title: string): string {
  const words = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return `meeting-${date}${words === '' ? '' : `-${words}`}`
    .slice(0, SLUG_LIMIT)
    .replace(/-+$/, '');
}

function instantOf(fields: Given, time: string): string | null {
  const zoned = zonedClockInstant(
    fields.get('date') ?? '',
    fields.get(time) ?? '',
    fields.get('timeZone') ?? '',
  );
  return zoned === null ? null : zoned.toISOString();
}

const meeting: Shape = (fields) => ({
  pageId: fields.get('pageId'),
  jdArea: fields.get('jdArea'),
  title: fields.get('title'),
  slug: slugOf(fields.get('date') ?? '', fields.get('title') ?? ''),
  entityPageId: given(fields.get('entityPageId')),
  startsAt: instantOf(fields, 'starts'),
  endsAt: instantOf(fields, 'ends'),
  timeZone: fields.get('timeZone'),
  attendeePersonIds: listed(fields, ATTENDEES),
  guestEmails: emailsOf(fields.get('guestEmails')),
  calendarSourceId: given(fields.get('calendarSourceId')),
});

const transcriptLine: Shape = (fields) => ({
  transcriptPageId: fields.get('transcriptPageId'),
  line: lineOf(fields.get('line')),
});

const only =
  (...names: readonly string[]): Shape =>
  (fields) =>
    Object.fromEntries(names.map((name) => [name, fields.get(name)]));

export const commsSchemas: ReadonlyMap<string, ZodType> = new Map<string, ZodType>(
  Object.entries(commsCommandSchemas),
);

export const commsShapes: ReadonlyMap<string, Shape> = new Map<string, Shape>([
  ['create_meeting', meeting],
  ['retry_calendar_event', only('meetingPageId')],
  [
    'set_meeting_entity',
    (fields) => ({
      meetingPageId: fields.get('meetingPageId'),
      entityPageId: given(fields.get('entityPageId')),
      applyToSeries: fields.get('applyToSeries') === 'true',
    }),
  ],
  ['link_topic', (fields) => ({ pageId: fields.get('pageId'), topic: given(fields.get('topic')) })],
  ['unlink_topic', only('pageId')],
  ['decide_link_suggestion', only('suggestionId', 'decision')],
  ['undo_meeting_link', only('suggestionId')],
  ['request_meeting_assist', only('meetingPageId', 'want')],
  ['confirm_task', only('taskId')],
  ['dismiss_task', only('taskId')],
  [
    'suggest_task_from_line',
    (fields) => ({
      ...transcriptLine(fields),
      title: fields.get('title'),
      ownerPersonId: given(fields.get('ownerPersonId')),
      due: given(fields.get('due')),
    }),
  ],
  ['capture_line_as_decision', transcriptLine],
  [
    'map_speaker',
    (fields) => ({
      transcriptPageId: fields.get('transcriptPageId'),
      label: fields.get('label'),
      personId: given(fields.get('personId')),
    }),
  ],
  [
    'watch_calendar',
    (fields) => ({
      googleCalendarId: given(fields.get('googleCalendarId')),
      jdArea: fields.get('jdArea'),
      entityPageId: given(fields.get('entityPageId')),
      label: fields.get('label'),
    }),
  ],
  ['unwatch_calendar', only('sourceId')],
  ['attach_recording', only('recordingId', 'meetingPageId')],
  ['retry_recording_copy', only('recordingId')],
  ['check_channel_now', only('jdArea')],
]);
