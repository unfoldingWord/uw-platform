import { describe, expect, it } from 'vitest';
import { desktopLabel } from './label.ts';
import { statusLine } from './status-words.ts';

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
