import { chatCommandWordSchema, type ChatCommandWord } from '@uw/contracts';
import { isoDateSchema } from '@uw/core/dates';

const TITLE_LIMIT = 200;
const LINE_LIMIT = 1000;

const addressed = /^@_?\*\*[^*]+\*\*\s+([a-z]+):?(?:\s+|$)/i;
const mention = /@_?\*\*([^*]+)\*\*/g;
const dueClause = /\bdue\s+(\d{4}-\d{2}-\d{2})\b/i;

export type ChatCommandText = { readonly word: ChatCommandWord; readonly rest: string };

export type FiledTaskText = {
  readonly title: string;
  readonly ownerName: string | null;
  readonly due: string | null;
};

function oneLine(text: string): string {
  return text.split(/\s+/).filter(Boolean).join(' ');
}

export function chatCommandOf(content: string): ChatCommandText | null {
  const found = addressed.exec(content.trim());
  const word = chatCommandWordSchema.safeParse(found?.[1]?.toLowerCase());
  if (found === null || !word.success) return null;
  return { word: word.data, rest: oneLine(content.trim().slice(found[0].length)) };
}

function validDue(text: string): string | null {
  const due = dueClause.exec(text)?.[1];
  return due !== undefined && isoDateSchema.safeParse(due).success ? due : null;
}

export function filedTaskOf(rest: string): FiledTaskText {
  const named = [...rest.matchAll(mention)][0]?.[1];
  const ownerName = named === undefined ? null : (named.split('|')[0]?.trim() ?? null);
  const due = validDue(rest);
  const withoutOwner = rest.replace(mention, ' ');
  const title = due === null ? withoutOwner : withoutOwner.replace(dueClause, ' ');
  return { title: oneLine(title).slice(0, TITLE_LIMIT), ownerName, due };
}

export function lineOf(rest: string): string {
  return oneLine(rest).slice(0, LINE_LIMIT);
}
