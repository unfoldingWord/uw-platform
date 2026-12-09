import type { OutboxEntry } from '@uw/contracts';
import { reasonText } from '@uw/ui/components/text.ts';

function text(entry: OutboxEntry, field: string): string | null {
  const value = new Map(Object.entries(entry.body)).get(field);
  return typeof value === 'string' && value.trim() !== '' ? value : null;
}

const describers: ReadonlyMap<string, (entry: OutboxEntry) => string> = new Map([
  ['update_page', (entry: OutboxEntry) => `Edit to ${text(entry, 'title') ?? 'a page'}`],
  ['create_page', (entry: OutboxEntry) => `New page ${text(entry, 'title') ?? ''}`.trim()],
  ['comment_page', () => 'Comment on a page'],
  ['create_row', (entry: OutboxEntry) => `New task ${text(entry, 'title') ?? ''}`.trim()],
  [
    'set_property',
    (entry: OutboxEntry) => `${reasonText(text(entry, 'property') ?? 'value')} of a task`,
  ],
  ['comment_task', () => 'Comment on a task'],
  ['check_task_item', () => 'Checklist item on a task'],
]);

export function entryTitle(entry: OutboxEntry): string {
  return describers.get(entry.command)?.(entry) ?? reasonText(entry.command);
}

export function entryText(entry: OutboxEntry, field: string): string {
  return text(entry, field) ?? '';
}
