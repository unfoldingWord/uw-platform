import { z } from 'zod';
import {
  createPageCommandSchema,
  jdAreaSchema,
  timeZoneSchema,
  type CreatePageCommand,
  type ErrorReason,
} from '@uw/contracts';
import { formatDate } from '@uw/core/dates';
import type { Principal } from '@uw/core/principal';
import type { Database } from '@uw/db/client';
import { boundedTitle } from './issue-pages.ts';
import { createPageAs, readPage } from './store.ts';

const MEETING = 'meeting';
const MOST_WORDS = 60;

const meetingPageInputSchema = z.strictObject({
  pageId: z.uuid(),
  requestId: z.uuid(),
  jdArea: jdAreaSchema,
  title: z.string().max(1000),
  startsAt: z.date(),
  timeZone: timeZoneSchema.nullable(),
  parentId: z.uuid().nullable(),
  bodyMd: z.string().max(1_000_000),
});

export type MeetingPageInput = z.infer<typeof meetingPageInputSchema>;

export type MeetingPage =
  | { readonly ok: true; readonly pageId: string; readonly created: boolean }
  | { readonly ok: false; readonly reason: ErrorReason };

type Write = { readonly traceId: string; readonly at: Date };

function slugsOf(input: MeetingPageInput): readonly string[] {
  const words = input.title
    .normalize('NFKD')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .slice(0, MOST_WORDS)
    .replace(/^-+|-+$/g, '');
  const base = [MEETING, formatDate(input.startsAt), words].filter((part) => part !== '').join('-');
  return [base, `${base}-${input.pageId.slice(0, 8)}`];
}

async function existing(
  db: Database,
  actor: Principal,
  input: MeetingPageInput,
  at: Date,
): Promise<MeetingPage | null> {
  const page = await readPage(db, actor, input.pageId, at);
  if (page === null) return null;
  if (page.type !== MEETING) return { ok: false, reason: 'page_exists' };
  return { ok: true, pageId: page.id, created: false };
}

function commandOf(input: MeetingPageInput, slug: string): CreatePageCommand | null {
  const parsed = createPageCommandSchema.safeParse({
    command: 'create_page',
    requestId: input.requestId,
    pageId: input.pageId,
    type: MEETING,
    jdArea: input.jdArea,
    slug,
    title: boundedTitle(input.title, 'Meeting'),
    parentId: input.parentId,
    frontmatter: { timeZone: input.timeZone },
    bodyMd: input.bodyMd,
    status: 'active',
  });
  return parsed.success ? parsed.data : null;
}

export async function ensureMeetingPage(
  db: Database,
  actor: Principal,
  raw: MeetingPageInput,
  write: Write,
): Promise<MeetingPage> {
  const parsed = meetingPageInputSchema.safeParse(raw);
  if (!parsed.success) return { ok: false, reason: 'invalid_value' };
  const input = parsed.data;
  const found = await existing(db, actor, input, write.at);
  if (found !== null) return found;
  for (const slug of slugsOf(input)) {
    const command = commandOf(input, slug);
    if (command === null) return { ok: false, reason: 'invalid_value' };
    const made = await createPageAs(db, actor, command, { ...write, writer: null });
    if (made.ok) return { ok: true, pageId: made.page.id, created: true };
    if (made.reason === 'page_exists') return (await existing(db, actor, input, write.at)) ?? made;
    if (made.reason !== 'slug_taken') return { ok: false, reason: made.reason };
  }
  return { ok: false, reason: 'slug_taken' };
}
