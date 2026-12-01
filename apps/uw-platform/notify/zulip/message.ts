import type { Wake } from '@uw/harness';
import { sentenceFor } from './sentences.ts';

export function zulipContent(wake: Wake, appOrigin: string): string {
  const sentence = sentenceFor(wake.reason) ?? '';
  const subject = wake.itemRef === null ? wake.harnessKey : `${wake.harnessKey} · ${wake.itemRef}`;
  return `${subject}: ${sentence}. ${appOrigin}${wake.link}`;
}
