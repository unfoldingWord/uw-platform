import { meetingRecord, transcriptLines } from '../../comms/meetings/reads.ts';
import { pageArea } from '../../pages/reads.ts';
import type { VerbContext } from '../context.ts';
import { gatedHandler, refusal, type Found, type VerbRefusal } from '../handler.ts';

type PageInput = { readonly pageId: string };

const hiddenMeeting = (input: PageInput) => refusal('meeting_not_found', { pageId: input.pageId });
const hiddenPage = (input: PageInput) => refusal('page_not_found', { pageId: input.pageId });

export function pageInArea(hidden: (input: PageInput) => VerbRefusal) {
  return async (context: VerbContext, input: PageInput): Promise<Found<null> | VerbRefusal> => {
    const area = await pageArea(context.db, input.pageId);
    if (area === null) return hidden(input);
    return { resource: { kind: 'area', area }, found: null };
  };
}

export const readMeetingVerb = gatedHandler({
  name: 'read_meeting',
  hidden: hiddenMeeting,
  resource: pageInArea(hiddenMeeting),
  run: async (context, input) => {
    const meeting = await meetingRecord(context.db, context.principal, input.pageId, context.at);
    if (meeting === null) return hiddenMeeting(input);
    return { status: 'accepted', output: { meeting } };
  },
});

export const readTranscriptVerb = gatedHandler({
  name: 'read_transcript',
  hidden: hiddenPage,
  resource: pageInArea(hiddenPage),
  run: async (context, input) => {
    const read = await transcriptLines(context.db, context.principal, input, context.at);
    if (read === null) return hiddenPage(input);
    return { status: 'accepted', output: { lines: read.lines, total: read.total } };
  },
});
