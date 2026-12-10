import { describe, expect, it } from 'vitest';
import type { AgentSummary, AgentsView, TimerRow } from '@uw/harness';
import { cadenceWords, Timers } from './timers.tsx';

const harnessId = '00000000-0000-4000-8000-0000000000a1';
const itemId = '00000000-0000-4000-8000-0000000000b1';

const agent = {
  title: 'Country brief',
  identity: 'agent:country-brief',
  status: 'active',
  runShape: 'workflow-run',
} as AgentSummary;

function viewWith(admin: boolean): AgentsView {
  return { harness: { id: harnessId }, agents: [agent], admin } as unknown as AgentsView;
}

const daily = {
  id: '00000000-0000-4000-8000-0000000000c1',
  persona: 'agent:country-brief',
  every: 'day',
  atMinute: 390,
  weekday: null,
  monthDay: null,
  title: 'Brief for {date}',
  nextRunAt: new Date('2026-12-10T06:30:00Z'),
  lastItemId: itemId,
} as TimerRow;

describe('HE-15 the Agents screen lists each timer and offers set and clear to an admin', () => {
  it('HE-15 words a cadence in UTC', () => {
    expect(cadenceWords(daily)).toBe('Every day at 06:30 UTC');
    expect(cadenceWords({ ...daily, every: 'week', weekday: 1 })).toBe('Every Monday at 06:30 UTC');
    expect(cadenceWords({ ...daily, every: 'month', monthDay: 15 })).toBe(
      'On day 15 of each month at 06:30 UTC',
    );
  });

  it('HE-15 shows set and clear to an admin and neither to anyone else', () => {
    const admin = String(Timers({ view: viewWith(true), timers: [daily] }));
    expect(admin).toContain('Country brief');
    expect(admin).toContain('2026-12-10 06:30 UTC');
    expect(admin).toContain(`/items/${itemId}`);
    expect(admin).toContain('data-command="clear_timer"');
    expect(admin).toContain('data-command="set_timer"');
    const reader = String(Timers({ view: viewWith(false), timers: [daily] }));
    expect(reader).not.toContain('clear_timer');
    expect(reader).not.toContain('set_timer');
  });
});
