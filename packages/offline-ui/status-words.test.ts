import { describe, expect, it } from 'vitest';
import { desktopLabel } from './label.ts';
import {
  statusActionLabel,
  statusLine,
  statusViewLine,
  statusViewSchema,
  type StatusView,
} from './status-words.ts';

describe('the status line says why sync is not available', () => {
  it.each([
    ['not_wired', 'Sync is not available: offline copies are not turned on for this platform.'],
    ['pending_approval', 'Sync is not available: your access is waiting for approval.'],
    ['not_permitted', 'Sync is not available: you may not keep an offline copy.'],
  ] as const)('for %s', (reason, line) => {
    expect(statusLine({ kind: 'refused', reason })).toBe(line);
  });

  it('asks for an update when the app speaks another protocol', () => {
    expect(statusLine({ kind: 'update_needed' })).toBe('This app needs an update to keep syncing.');
  });
});

describe('a desktop copy is labelled by its computer', () => {
  it.each([
    ['ana-mac', 'Desktop on ana-mac'],
    ['  field-laptop.local  ', 'Desktop on field-laptop.local'],
    ['', 'Desktop'],
    ['x'.repeat(100), `Desktop on ${'x'.repeat(69)}`],
  ])('%s is %s', (host, label) => {
    expect(desktopLabel(host)).toBe(label);
    expect(desktopLabel(host).length).toBeLessThanOrEqual(80);
  });
});

const clock = { now: new Date('2026-12-09T20:00:00.000Z'), timeZone: 'America/New_York' };
const copyAt = Date.parse('2026-12-09T19:16:00.000Z');

function view(kind: StatusView['kind'], more: Partial<StatusView> = {}): StatusView {
  return { kind, at: copyAt, count: 0, action: 'none', ...more };
}

describe('the status line shows times on the local clock', () => {
  it('says when the copy was last up to date in local time', () => {
    const status = { kind: 'up_to_date', at: '2026-12-09T19:16:00.000Z' } as const;
    expect(statusLine(status, clock)).toBe('Up to date as of 2:16 PM');
  });

  it('adds the local date when the copy is from another day', () => {
    const status = { kind: 'up_to_date', at: '2026-12-08T19:16:00.000Z' } as const;
    expect(statusLine(status, clock)).toBe('Up to date as of 2026-12-08 2:16 PM');
  });
});

describe('a live page shows a status only when something needs the person', () => {
  it.each([
    ['up_to_date', {}, null],
    ['sending', { count: 3 }, null],
    ['waiting', { count: 3 }, '3 changes waiting to send'],
    ['waiting', { count: 1 }, '1 change waiting to send'],
    ['offline_live', {}, 'Offline. This page will not save until you are back online'],
    ['sign_in', {}, "Sign in again to keep this computer's copy current"],
    ['conflicts', { count: 2 }, '2 changes need review'],
    ['conflicts', { count: 1 }, '1 change needs review'],
    ['reachable_dirty', {}, null],
  ] as const)('%s %o reads %s', (kind, more, line) => {
    expect(statusViewLine(view(kind, more), 'live', clock)).toBe(line);
  });

  it('says when the platform could not be reached and when it tries again', () => {
    const failed = view('sync_failed', { at: Date.parse('2026-12-09T19:05:00.000Z'), count: 30 });
    expect(statusViewLine(failed, 'live', clock)).toBe(
      'Could not reach the platform at 2:05 PM. Trying again in 30 seconds.',
    );
    expect(statusViewLine({ ...failed, count: 1 }, 'live', clock)).toBe(
      'Could not reach the platform at 2:05 PM. Trying again in 1 second.',
    );
  });
});

describe("the copy names itself as this computer's copy", () => {
  it.each([
    ['up_to_date', {}, "Offline · this computer's copy from 2:16 PM"],
    ['sending', { count: 2 }, "Offline · this computer's copy from 2:16 PM · 2 changes waiting"],
    ['waiting', { count: 1 }, "Offline · this computer's copy from 2:16 PM · 1 change waiting"],
    ['sign_in', {}, "Sign in again to keep this computer's copy current"],
    ['conflicts', { count: 2 }, '2 changes need review'],
    ['reachable_dirty', {}, 'Back online'],
    ['offline_live', {}, null],
  ] as const)('%s %o reads %s', (kind, more, line) => {
    expect(statusViewLine(view(kind, more), 'copy', clock)).toBe(line);
  });

  it('says the same as live when the platform could not be reached', () => {
    const failed = view('sync_failed', { at: Date.parse('2026-12-09T19:05:00.000Z'), count: 30 });
    expect(statusViewLine(failed, 'copy', clock)).toBe(statusViewLine(failed, 'live', clock));
  });
});

describe('the stopped kinds keep their existing words on both surfaces', () => {
  it.each([
    [view('update_needed'), 'This app needs an update to keep syncing.'],
    [view('erase_soon', { count: 3 }), 'This copy is erased in 3 days unless you connect.'],
    [
      view('revoked'),
      'This copy was removed from this device. Sign out and sign in again to start a new copy.',
    ],
    [
      view('refused', { reason: 'pending_approval' }),
      'Sync is not available: your access is waiting for approval.',
    ],
  ] as const)('%o', (shown, line) => {
    expect(statusViewLine(shown, 'live', clock)).toBe(line);
    expect(statusViewLine(shown, 'copy', clock)).toBe(line);
  });
});

describe('each status action has one label', () => {
  it.each([
    ['none', null],
    ['try_now', 'Try now'],
    ['sign_in', 'Sign in'],
    ['review', 'Review them'],
    ['go_live', 'Go to the live page'],
  ] as const)('%s is %s', (action, label) => {
    expect(statusActionLabel(action)).toBe(label);
  });
});

describe('a status view carries no free text', () => {
  it('parses a view the app publishes', () => {
    expect(statusViewSchema.parse(view('waiting', { count: 3 }))).toEqual(
      view('waiting', { count: 3 }),
    );
  });

  it.each([
    { ...view('waiting'), line: 'Click here' },
    { ...view('waiting'), kind: 'pwned' },
    { ...view('waiting'), action: 'run' },
    { ...view('waiting'), count: -1 },
    { ...view('waiting'), at: 1.5 },
    { ...view('waiting'), at: 8.64e15 + 1 },
    { ...view('refused'), reason: 'because' },
  ])('refuses %o', (forged) => {
    expect(statusViewSchema.safeParse(forged).success).toBe(false);
  });

  it('parses the last instant a Date can hold and draws a line for it', () => {
    const latest = statusViewSchema.parse(view('up_to_date', { at: 8.64e15 }));
    expect(statusViewLine(latest, 'copy', { now: new Date(0), timeZone: 'UTC' })).toContain('from');
  });

  it('needs a reason for a refusal and refuses one on any other kind', () => {
    expect(statusViewSchema.safeParse(view('refused')).success).toBe(false);
    expect(statusViewSchema.safeParse(view('waiting', { reason: 'not_wired' })).success).toBe(
      false,
    );
  });
});
