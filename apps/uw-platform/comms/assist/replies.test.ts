import { describe, expect, it } from 'vitest';
import {
  actionItems,
  keptLinks,
  linkFate,
  numberedTranscript,
  replyOf,
  transcriptLines,
} from './replies.ts';

const ENTITY = '00000000-0000-4000-8000-00000000e001';
const OTHER = '00000000-0000-4000-8000-00000000e002';
const OUTSIDE = '00000000-0000-4000-8000-00000000e009';
const ANA = { id: '00000000-0000-4000-8000-00000000a001', name: 'Ana Lima' };
const ANDRE = { id: '00000000-0000-4000-8000-00000000a002', name: 'Ana Souza' };
const BEN = { id: '00000000-0000-4000-8000-00000000a003', name: 'Ben Okafor' };

const body = [
  '**Ana Lima** [00:00:05] Welcome to the translation review.',
  '**Ben Okafor** [00:01:10] I will send the budget by Friday.',
  '**Ana Lima** [00:02:00] Ana will draft the report.',
].join('\n');

describe('assist replies', () => {
  it('CM-15 at 8500 bp a link applies, below it waits, below 5000 it drops', () => {
    expect(linkFate(10_000)).toBe('applied');
    expect(linkFate(8500)).toBe('applied');
    expect(linkFate(8499)).toBe('pending');
    expect(linkFate(5000)).toBe('pending');
    expect(linkFate(4999)).toBe('dropped');
  });

  it('ids outside the candidates are dropped', () => {
    const links = [
      { entityPageId: OUTSIDE, confidenceBp: 9900, why: 'Named in the agenda.' },
      { entityPageId: ENTITY, confidenceBp: 6000, why: 'Discussed at length.' },
      { entityPageId: ENTITY, confidenceBp: 9000, why: 'The program by name.' },
      { entityPageId: OTHER, confidenceBp: 1200, why: 'Mentioned once.' },
    ];
    expect(keptLinks(links, new Set([ENTITY, OTHER]))).toEqual([
      { entityPageId: ENTITY, confidenceBp: 9000, why: 'The program by name.' },
    ]);
  });

  it('reads a reply in a fence or bare, and refuses anything off the schema', () => {
    const json = JSON.stringify({ links: [], actions: [] });
    expect(replyOf('```json\n' + json + '\n```')).toEqual({ links: [], actions: [] });
    expect(replyOf(`Here you are: ${json}`)).toEqual({ links: [], actions: [] });
    expect(replyOf('{"links": [{"entityPageId": "x"}]}')).toBeNull();
    expect(replyOf('no json here')).toBeNull();
    expect(replyOf(null)).toBeNull();
  });
});

describe('assist transcript lines and action items', () => {
  it('numbers transcript lines from one and parses speaker and time', () => {
    const lines = transcriptLines(`${body}\nloose text`);
    expect(lines.at(1)).toEqual({
      n: 2,
      speaker: 'Ben Okafor',
      at: '00:01:10',
      text: 'I will send the budget by Friday.',
    });
    expect(lines.at(3)).toEqual({ n: 4, speaker: '', at: '00:00:00', text: 'loose text' });
    expect(numberedTranscript(lines.slice(0, 1))).toBe(
      '1| Ana Lima [00:00:05] Welcome to the translation review.',
    );
  });

  it('CM-16 action items keep the excerpt copied from the line, never the model text', () => {
    const lines = transcriptLines(body);
    const items = actionItems(
      [
        { title: 'Send the budget', ownerName: 'Ben', line: 2, due: '2026-12-04' },
        { title: 'Invented', ownerName: null, line: 9, due: null },
      ],
      lines,
      [ANA, BEN],
    );
    expect(items).toEqual([
      {
        title: 'Send the budget',
        ownerPersonId: BEN.id,
        line: 2,
        excerpt: 'Ben Okafor [00:01:10] I will send the budget by Friday.',
        due: '2026-12-04',
      },
    ]);
  });

  it('an owner outside the attendees is null, as is an ambiguous one and a bad date', () => {
    const lines = transcriptLines(body);
    const items = actionItems(
      [
        { title: 'Draft the report', ownerName: 'Ana', line: 3, due: 'next Friday' },
        { title: 'Call the funder', ownerName: 'Zed Stranger', line: 1, due: '2026-02-30' },
      ],
      lines,
      [ANA, ANDRE, BEN],
    );
    expect(items.map((item) => [item.ownerPersonId, item.due])).toEqual([
      [null, null],
      [null, null],
    ]);
  });
});
