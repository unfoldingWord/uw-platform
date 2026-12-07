import type { ErrorReason } from '@uw/contracts';

type Call = { readonly verb: string; readonly args: Readonly<Record<string, unknown>> };

export function commsCalls(host: string): Call[] {
  const pageId = crypto.randomUUID();
  const meeting = { meetingPageId: pageId };
  return [
    {
      verb: 'list_meetings',
      args: { from: '2026-01-01T00:00:00Z', to: '2027-01-01T00:00:00Z', limit: 10 },
    },
    { verb: 'read_meeting', args: { pageId } },
    { verb: 'read_transcript', args: { pageId, fromLine: 0, limit: 10 } },
    {
      verb: 'suggest_meeting_link',
      args: { ...meeting, entityPageId: crypto.randomUUID(), why: 'Named in the agenda.' },
    },
    {
      verb: 'suggest_meeting_task',
      args: { ...meeting, title: 'Send the budget', ownerPersonId: null, line: null, due: null },
    },
    {
      verb: 'file_intake',
      args: {
        jdArea: '80-89',
        kind: 'request',
        title: `intake from ${host}`,
        bodyMd: 'A request filed in conformance.',
        entityPageId: null,
      },
    },
    { verb: 'read_conversation', args: { pageId, after: null, limit: 10 } },
    { verb: 'add_to_conversation', args: { pageId, bodyMd: 'A turn from conformance.' } },
  ];
}

export const commsOutcomes = new Map<string, 'accepted' | ErrorReason>([
  ['list_meetings', 'accepted'],
  ['read_meeting', 'meeting_not_found'],
  ['read_transcript', 'page_not_found'],
  ['suggest_meeting_link', 'meeting_not_found'],
  ['suggest_meeting_task', 'meeting_not_found'],
  ['file_intake', 'accepted'],
  ['read_conversation', 'page_not_found'],
  ['add_to_conversation', 'page_not_found'],
]);
