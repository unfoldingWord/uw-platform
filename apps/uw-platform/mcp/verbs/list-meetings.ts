import { listMeetings } from '../../comms/meetings/reads.ts';
import { rowFilteredHandler } from '../handler.ts';

export const listMeetingsVerb = rowFilteredHandler({
  name: 'list_meetings',
  rows: (context, input) => listMeetings(context.db, context.principal, input, context.at),
  resources: async () => (meeting) => ({ kind: 'area', area: meeting.jdArea }),
  reply: (meetings) => ({ status: 'accepted', output: { meetings: [...meetings] } }),
});
