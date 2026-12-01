import { renderUntrusted, type UntrustedContent } from '@uw/harness';

export type LinkPromptSource = {
  readonly transcript: UntrustedContent;
  readonly calendar: UntrustedContent | null;
  readonly candidates: UntrustedContent;
};

export type ActionsPromptSource = {
  readonly transcript: UntrustedContent;
  readonly attendees: readonly string[];
};

function calendarLines(calendar: UntrustedContent | null): readonly string[] {
  if (calendar === null) return ['No calendar text.'];
  return ['The calendar entry for this meeting:', renderUntrusted(calendar)];
}

export function linkPrompt(source: LinkPromptSource): string {
  return [
    'Decide which of the candidate pages this meeting serves.',
    '',
    ...calendarLines(source.calendar),
    '',
    'The candidate pages, one per line as id | type | title:',
    renderUntrusted(source.candidates),
    '',
    'The transcript, one numbered line per turn:',
    renderUntrusted(source.transcript),
    '',
    'Answer with one JSON object and nothing else, in this shape:',
    '{"links": [{"entityPageId": "<a candidate id>", "confidenceBp": <0 to 10000>, "why": "<one sentence, at most 300 characters>"}], "actions": []}',
    'Name only candidate ids. Leave links empty when no candidate fits.',
  ].join('\n');
}

function attendeeLines(attendees: readonly string[]): readonly string[] {
  if (attendees.length === 0) return ['No attendee is known.'];
  return ['The attendees:', ...attendees.map((name) => `- ${name}`)];
}

export function actionsPrompt(source: ActionsPromptSource): string {
  return [
    'List the action items people agreed to in this meeting.',
    '',
    ...attendeeLines(source.attendees),
    '',
    'The transcript, one numbered line per turn:',
    renderUntrusted(source.transcript),
    '',
    'Answer with one JSON object and nothing else, in this shape:',
    '{"links": [], "actions": [{"title": "<what is to be done>", "ownerName": "<an attendee name or null>", "line": <the line number it was said on>, "due": "<the stated due date as an ISO calendar date, or null>"}]}',
    'Use only line numbers from the transcript. Name an owner only when the line says who.',
  ].join('\n');
}
