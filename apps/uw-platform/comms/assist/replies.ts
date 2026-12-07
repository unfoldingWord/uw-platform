import {
  ASSISTED_LINK_APPLY_BP,
  ASSISTED_LINK_FLOOR_BP,
  ORIGIN_EXCERPT_LIMIT,
  assistReplySchema,
  type AssistAction,
  type AssistLink,
  type AssistReply,
  type TranscriptLine,
} from '@uw/contracts';
import { formatDate, parseDate } from '@uw/core/dates';
import { nameIndex, resolveTarget, type NamedPerson } from '../../people/name-resolution.ts';

export type LinkFate = 'applied' | 'pending' | 'dropped';

export type ActionItem = {
  readonly title: string;
  readonly ownerPersonId: string | null;
  readonly line: number;
  readonly excerpt: string;
  readonly due: string | null;
};

const TURN_LINE = /^\*\*(.+?)\*\* \[(\d{2}:\d{2}:\d{2})\] ?(.*)$/;
const FENCED = /```(?:json)?\s*([\s\S]*?)```/;
const NO_TIME = '00:00:00';

export function linkFate(confidenceBp: number): LinkFate {
  if (confidenceBp >= ASSISTED_LINK_APPLY_BP) return 'applied';
  return confidenceBp >= ASSISTED_LINK_FLOOR_BP ? 'pending' : 'dropped';
}

function jsonText(text: string): string | null {
  const fenced = FENCED.exec(text)?.[1] ?? text;
  const open = fenced.indexOf('{');
  const close = fenced.lastIndexOf('}');
  return open < 0 || close < open ? null : fenced.slice(open, close + 1);
}

function parsedJson(text: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return null;
  }
}

export function replyOf(text: string | null): AssistReply | null {
  const json = text === null ? null : jsonText(text);
  if (json === null) return null;
  const reply = assistReplySchema.safeParse(parsedJson(json));
  return reply.success ? reply.data : null;
}

export function keptLinks(
  links: readonly AssistLink[],
  candidates: ReadonlySet<string>,
): AssistLink[] {
  const best = new Map<string, AssistLink>();
  for (const link of links) {
    if (!candidates.has(link.entityPageId) || linkFate(link.confidenceBp) === 'dropped') continue;
    const held = best.get(link.entityPageId);
    if (held === undefined || held.confidenceBp < link.confidenceBp) {
      best.set(link.entityPageId, link);
    }
  }
  return [...best.values()];
}

export function transcriptLines(body: string): TranscriptLine[] {
  if (body === '') return [];
  return body.split('\n').map((raw, index) => {
    const turn = TURN_LINE.exec(raw);
    const n = index + 1;
    if (turn === null) return { n, speaker: '', at: NO_TIME, text: raw };
    return { n, speaker: turn[1] ?? '', at: turn[2] ?? NO_TIME, text: turn[3] ?? '' };
  });
}

export function lineText(line: TranscriptLine): string {
  return line.speaker === '' ? line.text : `${line.speaker} [${line.at}] ${line.text}`;
}

export function numberedTranscript(lines: readonly TranscriptLine[]): string {
  return lines.map((line) => `${String(line.n)}| ${lineText(line)}`).join('\n');
}

function ownerOf(index: ReturnType<typeof nameIndex>, name: string | null): string | null {
  if (name === null) return null;
  const found = resolveTarget(index, { toPersonId: null, toText: name });
  return found.kind === 'resolved' ? found.person.id : null;
}

function dueOf(stated: string | null): string | null {
  if (stated === null) return null;
  try {
    const day = formatDate(parseDate(stated));
    return day === stated ? day : null;
  } catch {
    return null;
  }
}

export function actionItems(
  actions: readonly AssistAction[],
  lines: readonly TranscriptLine[],
  attendees: readonly NamedPerson[],
): ActionItem[] {
  const index = nameIndex(attendees);
  const byNumber = new Map(lines.map((line) => [line.n, line]));
  return actions.flatMap((action) => {
    const line = byNumber.get(action.line);
    if (line === undefined) return [];
    return [
      {
        title: action.title.trim(),
        ownerPersonId: ownerOf(index, action.ownerName),
        line: line.n,
        excerpt: lineText(line).slice(0, ORIGIN_EXCERPT_LIMIT),
        due: dueOf(action.due),
      },
    ];
  });
}
