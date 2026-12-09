import { z } from 'zod';

type Json = z.core.util.JSONType;

export type FileView = {
  readonly id: string;
  readonly version: number | null;
  readonly title: string;
  readonly frontmatter: Readonly<Record<string, Json>>;
  readonly bodyMd: string;
};

export type ParsedFile = {
  readonly uwId: string | null;
  readonly uwVersion: number | null;
  readonly title: string | null;
  readonly fields: ReadonlyMap<string, unknown>;
  readonly odd: boolean;
  readonly bodyMd: string;
};

const FENCE = '---';
const reserved: ReadonlySet<string> = new Set(['uw_id', 'uw_version', 'title']);
const keyChars = /^[A-Za-z0-9_-]+$/;

function line(key: string, value: Json): string {
  return `${key}: ${JSON.stringify(value)}`;
}

export function renderFile(view: FileView): string {
  const top = [line('uw_id', view.id)];
  if (view.version !== null) top.push(line('uw_version', view.version));
  top.push(line('title', view.title));
  for (const [key, value] of Object.entries(view.frontmatter)) {
    if (!reserved.has(key)) top.push(line(key, value));
  }
  return [FENCE, ...top, FENCE, view.bodyMd].join('\n');
}

function valueOf(raw: string): unknown {
  try {
    return JSON.parse(raw);
  } catch {
    return raw;
  }
}

function fieldsOf(lines: readonly string[]): { fields: Map<string, unknown>; odd: boolean } {
  const fields = new Map<string, unknown>();
  let odd = false;
  for (const text of lines) {
    const cut = text.indexOf(':');
    const key = cut === -1 ? '' : text.slice(0, cut);
    const raw = text.slice(cut + 1);
    if (!keyChars.test(key) || fields.has(key) || !(raw === '' || raw.startsWith(' '))) odd = true;
    else fields.set(key, valueOf(raw.trim()));
  }
  return { fields, odd };
}

function textField(fields: ReadonlyMap<string, unknown>, key: string): string | null {
  const value = fields.get(key);
  return typeof value === 'string' ? value : null;
}

function parsedOf(lines: readonly string[], bodyMd: string): ParsedFile {
  const { fields, odd } = fieldsOf(lines);
  const id = z.uuid().safeParse(fields.get('uw_id'));
  const version = z.number().int().min(1).safeParse(fields.get('uw_version'));
  return {
    uwId: id.success ? id.data : null,
    uwVersion: version.success ? version.data : null,
    title: textField(fields, 'title'),
    fields,
    odd,
    bodyMd,
  };
}

export function parseFile(raw: string): ParsedFile | null {
  const text = raw.replace(/\r\n/g, '\n');
  if (!text.startsWith(`${FENCE}\n`)) return parsedOf([], text);
  const lines = text.split('\n');
  const end = lines.indexOf(FENCE, 1);
  if (end === -1) return null;
  return parsedOf(lines.slice(1, end), lines.slice(end + 1).join('\n'));
}

function stable(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stable).join(',')}]`;
  if (typeof value !== 'object' || value === null) return JSON.stringify(value) ?? 'null';
  const keys = Object.keys(value).sort();
  const entries = new Map(Object.entries(value));
  return `{${keys.map((key) => `${JSON.stringify(key)}:${stable(entries.get(key))}`).join(',')}}`;
}

function rest(fields: ReadonlyMap<string, unknown>): string {
  return stable(Object.fromEntries([...fields].filter(([key]) => !reserved.has(key))));
}

export function sameTop(parsed: ParsedFile, view: FileView): boolean {
  if (parsed.odd || parsed.uwId !== view.id || parsed.uwVersion !== view.version) return false;
  return rest(parsed.fields) === rest(new Map(Object.entries(view.frontmatter)));
}
