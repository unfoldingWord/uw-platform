import { speakerLabelSchema } from '@uw/contracts';

export type TranscriptTurn = {
  readonly label: string;
  readonly atSeconds: number;
  readonly text: string;
};

export type ParsedTranscript = {
  readonly turns: readonly TranscriptTurn[];
  readonly durationSeconds: number;
};

const UNKNOWN_SPEAKER = 'Unknown speaker';

const HEADER = /^\uFEFF?WEBVTT(?:\s|$)/;
const TIMING =
  /^(\d{2,}):([0-5]\d):([0-5]\d)\.(\d{3})\s+-->\s+(\d{2,}):([0-5]\d):([0-5]\d)\.(\d{3})/;
const SPEAKER = /^([^:]{1,120}):\s+(.*)$/;
const MARKUP = /<[^>]*>|\*\*/g;
const MOST_TEXT = 4000;

function seconds(hours: string, minutes: string, rest: string): number {
  return Number(hours) * 3600 + Number(minutes) * 60 + Number(rest);
}

function clean(text: string): string {
  return text.replace(MARKUP, '').split(/\s+/).filter(Boolean).join(' ').slice(0, MOST_TEXT);
}

function speakerOf(text: string): { readonly label: string; readonly text: string } {
  const match = SPEAKER.exec(text);
  const label = speakerLabelSchema.safeParse(match?.[1]?.trim());
  if (match === null || !label.success) return { label: UNKNOWN_SPEAKER, text };
  return { label: label.data, text: match[2] ?? '' };
}

type Cue = { readonly turn: TranscriptTurn; readonly endSeconds: number };

type Timing = { readonly at: number; readonly startSeconds: number; readonly endSeconds: number };

function timingOf(block: readonly string[]): Timing | null {
  const at = block.findIndex((line) => TIMING.test(line));
  const timing = TIMING.exec(block.at(at) ?? '');
  if (at === -1 || timing === null) return null;
  const [, h1 = '0', m1 = '0', s1 = '0', , h2 = '0', m2 = '0', s2 = '0'] = timing;
  return { at, startSeconds: seconds(h1, m1, s1), endSeconds: seconds(h2, m2, s2) };
}

function cueOf(block: readonly string[]): Cue | null {
  const timing = timingOf(block);
  if (timing === null) return null;
  const spoken = speakerOf(clean(block.slice(timing.at + 1).join(' ')));
  const text = clean(spoken.text);
  if (text === '') return null;
  return {
    turn: { label: spoken.label, atSeconds: timing.startSeconds, text },
    endSeconds: timing.endSeconds,
  };
}

function blocksOf(text: string): readonly (readonly string[])[] {
  return text
    .split(/\r?\n\s*\r?\n/)
    .map((block) => block.split(/\r?\n/).map((line) => line.trim()))
    .filter((lines) => lines.some((line) => line !== ''));
}

export function parseVtt(text: string): ParsedTranscript | null {
  if (!HEADER.test(text)) return null;
  const cues = blocksOf(text).flatMap((block) => {
    const cue = cueOf(block);
    return cue === null ? [] : [cue];
  });
  if (cues.length === 0) return null;
  return {
    turns: cues.map((cue) => cue.turn),
    durationSeconds: Math.max(...cues.map((cue) => cue.endSeconds)),
  };
}

function clock(total: number): string {
  const two = (value: number) => String(value).padStart(2, '0');
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  return [two(hours), two(minutes), two(total % 60)].join(':');
}

export function transcriptBody(turns: readonly TranscriptTurn[]): string {
  return turns
    .map((turn) => `**${turn.label}** [${clock(turn.atSeconds)}] ${turn.text}`)
    .join('\n');
}

export function speakerLabels(turns: readonly TranscriptTurn[]): readonly string[] {
  return [...new Set(turns.map((turn) => turn.label))];
}
