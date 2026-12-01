import { proposeMeetingLink, proposeMeetingTask } from '../../comms/assist/proposals.ts';
import type { VerbContext } from '../context.ts';
import { gatedHandler, refusal } from '../handler.ts';
import { pageInArea } from './comms-meetings.ts';

type MeetingInput = { readonly meetingPageId: string };

const hiddenMeeting = (input: MeetingInput) =>
  refusal('meeting_not_found', { pageId: input.meetingPageId });

const meetingArea = (context: VerbContext, input: MeetingInput) =>
  pageInArea(() => hiddenMeeting(input))(context, { pageId: input.meetingPageId });

function writeOf(context: VerbContext) {
  return { traceId: context.traceId, at: context.at, newId: () => crypto.randomUUID() };
}

export const suggestMeetingLinkVerb = gatedHandler({
  name: 'suggest_meeting_link',
  hidden: hiddenMeeting,
  resource: meetingArea,
  run: async (context, input) => {
    const made = await proposeMeetingLink(context.db, context.principal, input, writeOf(context));
    if (!made.ok)
      return made.reason === 'meeting_not_found'
        ? hiddenMeeting(input)
        : refusal(made.reason, { ...made.detail });
    return { status: 'accepted', output: { suggestionId: made.suggestionId, state: made.state } };
  },
});

export const suggestMeetingTaskVerb = gatedHandler({
  name: 'suggest_meeting_task',
  hidden: hiddenMeeting,
  resource: meetingArea,
  run: async (context, input) => {
    const made = await proposeMeetingTask(context.db, context.principal, input, writeOf(context));
    if (!made.ok)
      return made.reason === 'meeting_not_found'
        ? hiddenMeeting(input)
        : refusal(made.reason, { ...made.detail });
    return { status: 'accepted', output: { taskId: made.taskId, status: 'suggested' } };
  },
});
