import { describe, expect, it } from 'vitest';
import { parseVtt, transcriptBody } from './vtt.ts';

const zoomVtt = [
  'WEBVTT',
  '',
  '1',
  '00:00:01.000 --> 00:00:04.000',
  'Ana Lima: Welcome, everyone.',
  '',
  '2',
  '00:01:05.500 --> 00:01:09.250',
  'Ben Okafor: Thanks. We can start',
  'with Ruth.',
  '',
  '3',
  '01:02:03.000 --> 01:02:07.900',
  'no speaker on this line',
  '',
].join('\r\n');

describe('the Zoom VTT parser', () => {
  it('parses a zoom VTT into speaker turns with offsets and a duration', () => {
    const parsed = parseVtt(zoomVtt);
    expect(parsed).toEqual({
      turns: [
        { label: 'Ana Lima', atSeconds: 1, text: 'Welcome, everyone.' },
        { label: 'Ben Okafor', atSeconds: 65, text: 'Thanks. We can start with Ruth.' },
        { label: 'Unknown speaker', atSeconds: 3723, text: 'no speaker on this line' },
      ],
      durationSeconds: 3727,
    });
  });

  it('writes one line per turn as bold label, offset and text', () => {
    const parsed = parseVtt(zoomVtt);
    expect(parsed === null ? null : transcriptBody(parsed.turns)).toBe(
      [
        '**Ana Lima** [00:00:01] Welcome, everyone.',
        '**Ben Okafor** [00:01:05] Thanks. We can start with Ruth.',
        '**Unknown speaker** [01:02:03] no speaker on this line',
      ].join('\n'),
    );
  });

  it('answers null for text that is not WEBVTT or has no cue', () => {
    expect(parseVtt('hello')).toBeNull();
    expect(parseVtt('WEBVTT\n\n')).toBeNull();
  });

  it('skips a cue whose timing line is malformed and drops markup from the text', () => {
    const text = [
      'WEBVTT',
      '',
      'xx --> yy',
      'Ana: lost',
      '',
      '00:00:02.000 --> 00:00:03.000',
      'Ana: <v Ana>kept</v>  **here**',
    ].join('\n');
    expect(parseVtt(text)?.turns).toEqual([{ label: 'Ana', atSeconds: 2, text: 'kept here' }]);
  });
});
