import { describe, expect, it } from 'vitest';
import {
  advisoryLocks,
  githubRepoKey,
  lockKeyPrefixes,
  pageTopicsKey,
  zoomRecordingKey,
} from './advisory-locks.ts';

function clashes(keys: readonly string[]): string[] {
  return keys.flatMap((key, index) =>
    keys
      .filter((other, at) => at !== index && other.startsWith(key))
      .map((other) => `${key} ${other}`),
  );
}

describe('FD-8 FD-9 advisory lock keys live in one registry, in one key space', () => {
  it('names the grant-command, page re-parent, built-in and measure slot keys as strings', () => {
    expect(advisoryLocks).toEqual({
      grantCommands: 'acl-grant-commands',
      pageReparenting: 'pages-reparenting',
      builtInCollections: 'collections-built-in',
      measureRunSlots: 'measure-run-slots',
    });
  });

  it('lists the string key prefixes the kernel and the event trigger use', () => {
    expect(lockKeyPrefixes).toEqual([
      'harness-stage-claims:',
      'harness-stages:',
      'harness_events:',
      'github-issue:',
      'github-repo:',
      'persona-activation:',
      'persona-identity:',
      'harness-breaker',
      'harness-run-persona:',
      'zulip-topics:',
      'assistant-request:',
      'assistant-harness:',
      'assistant-pool',
      'jd-allocation:',
      'comms-page-topics:',
      'comms-zoom-recording:',
    ]);
  });

  it('#254 builds the page-topic key per channel, case-folded, under its registered prefix', () => {
    expect(pageTopicsKey('30-39 Comms')).toBe('comms-page-topics:30-39 comms');
    expect(pageTopicsKey('30-39 COMMS')).toBe(pageTopicsKey('30-39 comms'));
    expect(lockKeyPrefixes).toContain('comms-page-topics:');
    expect(clashes([...lockKeyPrefixes, ...Object.values(advisoryLocks)])).toEqual([]);
  });

  it('builds the Zoom recording key per meeting uuid, under its registered prefix', () => {
    expect(zoomRecordingKey('uuid-1==')).toBe('comms-zoom-recording:uuid-1==');
    expect(lockKeyPrefixes).toContain('comms-zoom-recording:');
  });

  it('builds the GitHub repository key under its registered prefix', () => {
    expect(githubRepoKey(9100000001)).toBe('github-repo:9100000001');
    expect(lockKeyPrefixes).toContain(githubRepoKey(9100000001).replace(/\d+$/, ''));
  });

  it('keeps every key distinct from, and no prefix of, another', () => {
    expect(clashes([...Object.values(advisoryLocks), ...lockKeyPrefixes])).toEqual([]);
    expect(clashes(['a', 'ab'])).toEqual(['a ab']);
  });
});
