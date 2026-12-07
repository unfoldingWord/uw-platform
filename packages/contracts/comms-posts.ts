import { z } from 'zod';

export const channelSentenceKeys = [
  'meeting_page_ready',
  'transcript_ready',
  'links_to_review',
  'tasks_waiting',
  'topic_linked',
  'filed_task',
  'filed_intake',
  'filed_idea',
  'captured',
  'capture_suggested',
  'conversation_reply',
  'refused_unknown_sender',
  'refused_not_editor',
  'refused_not_linked',
  'refused_no_anchor',
  'help',
] as const;

export const channelSentenceKeySchema = z.enum(channelSentenceKeys);

export const platformPathSchema = z
  .string()
  .max(500)
  .regex(/^\/(?!\/)[A-Za-z0-9/_.~?=&%-]*$/, 'a platform-relative path');

export type ChannelSentenceKey = z.infer<typeof channelSentenceKeySchema>;
export type PlatformPath = z.infer<typeof platformPathSchema>;

export const channelSentences = {
  meeting_page_ready: 'The meeting page is ready.',
  transcript_ready: 'The transcript is ready.',
  links_to_review: 'Proposed links wait for a person.',
  tasks_waiting: 'Suggested tasks wait for their owners.',
  topic_linked: 'This topic is linked to a page.',
  filed_task: 'Filed as a suggested task.',
  filed_intake: 'Filed as a suggested intake item.',
  filed_idea: 'Filed as a suggested idea.',
  captured: 'Captured on the linked page.',
  capture_suggested: 'Captured as a suggested change; a person decides.',
  conversation_reply: 'There is a new reply in this conversation.',
  refused_unknown_sender: 'Your Zulip address is not linked to a person on the platform.',
  refused_not_editor: 'You need edit access to this area to file from chat.',
  refused_not_linked: 'This topic is not linked to a page.',
  refused_no_anchor: 'Add a line to the page before capturing to it.',
  help: 'Words: task, intake, idea, decision, action.',
} as const satisfies Record<ChannelSentenceKey, string>;

const sentenceByKey: ReadonlyMap<string, string> = new Map(Object.entries(channelSentences));

export function channelNoticeText(
  key: ChannelSentenceKey,
  appOrigin: string,
  path: string,
): string {
  return `${sentenceByKey.get(key) ?? ''} ${appOrigin}${path}`;
}
