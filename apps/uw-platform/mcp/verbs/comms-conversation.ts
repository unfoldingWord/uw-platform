import { addComment, turnsOf } from '../../pages/comments.ts';
import { gatedHandler, refusal } from '../handler.ts';
import { pageInArea } from './comms-meetings.ts';

type PageInput = { readonly pageId: string };

const hiddenPage = (input: PageInput) => refusal('page_not_found', { pageId: input.pageId });

export const readConversationVerb = gatedHandler({
  name: 'read_conversation',
  hidden: hiddenPage,
  resource: pageInArea(hiddenPage),
  run: async (context, input) => {
    const read = await turnsOf(context.db, context.principal, input, context.at);
    if (read === null) return hiddenPage(input);
    return { status: 'accepted', output: { turns: [...read.turns], next: read.next } };
  },
});

export const addToConversationVerb = gatedHandler({
  name: 'add_to_conversation',
  hidden: hiddenPage,
  resource: pageInArea(hiddenPage),
  run: async (context, input) => {
    const commentId = crypto.randomUUID();
    const command = {
      command: 'comment_page' as const,
      requestId: crypto.randomUUID(),
      commentId,
      pageId: input.pageId,
      bodyMd: input.bodyMd,
      quote: null,
    };
    const origin = { via: 'mcp' as const, zulipMessageId: null };
    const added = await addComment(context.db, context.principal, command, context.at, origin);
    if (!added.ok)
      return added.reason === 'page_not_found' ? hiddenPage(input) : refusal(added.reason);
    return { status: 'accepted', output: { turnId: commentId } };
  },
});
