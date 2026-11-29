import { describe, expect, it } from 'vitest';
import { calendarId, calendarWorld, describeCalendarContract } from './calendar-contract.ts';
import { memoryCalendar } from './memory-calendar.ts';

describeCalendarContract('the memory adapter', async () => memoryCalendar(calendarWorld));

async function listed(subject: ReturnType<typeof memoryCalendar>, syncToken: string | null) {
  const page = await subject.calendar.changes(calendarId, syncToken, null);
  if (!page.ok) throw new Error(`refused: ${page.reason}`);
  return page.value;
}

describe('the memory calendar test controls', () => {
  it('update returns the changed event to the next incremental sync', async () => {
    const subject = memoryCalendar({ ...calendarWorld, pageSize: 5 });
    const first = await listed(subject, null);
    const changed = {
      ...first.items[0],
      id: 'evt-a',
      status: 'confirmed' as const,
      visibility: 'private',
    };
    subject.update(calendarId, changed);
    const next = await listed(subject, first.nextSyncToken ?? null);
    expect(next.items.map((event) => [event.id, event.visibility])).toEqual([['evt-a', 'private']]);
  });

  it('purge drops an event with no tombstone from the full list', async () => {
    const subject = memoryCalendar({ ...calendarWorld, pageSize: 5 });
    const first = await listed(subject, null);
    subject.purge(calendarId, 'evt-b');
    expect((await listed(subject, first.nextSyncToken ?? null)).items).toEqual([]);
    expect((await listed(subject, null)).items.map((event) => event.id)).toEqual([
      'evt-a',
      'evt-c',
    ]);
  });
});
