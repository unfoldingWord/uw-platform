import { and, eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import {
  transcriptFrontmatterSchema,
  transcriptSpeakerSchema,
  type ErrorReason,
} from '@uw/contracts';
import { can } from '@uw/core/acl';
import type { Principal } from '@uw/core/principal';
import type { Database, Transaction } from '@uw/db/client';
import { pages } from '@uw/db/schema';
import { replayOf } from './replay.ts';
import { lockedPage, readPage, snapshot, toPage, type PageResult } from './store.ts';

const TRANSCRIPT = 'transcript';
const MEETING = 'meeting';
const MOST_SLUG = 120;

const transcriptInputSchema = z.strictObject({
  pageId: z.uuid(),
  title: z.string().trim().min(1).max(200),
  bodyMd: z.string().min(1).max(1_000_000),
  frontmatter: transcriptFrontmatterSchema,
});

const speakersInputSchema = z.strictObject({
  pageId: z.uuid(),
  requestId: z.uuid(),
  speakers: z.array(transcriptSpeakerSchema),
});

export type TranscriptPageInput = z.input<typeof transcriptInputSchema>;
type TranscriptInput = z.output<typeof transcriptInputSchema>;

export type TranscriptPage =
  | { readonly ok: true; readonly pageId: string; readonly created: boolean }
  | { readonly ok: false; readonly reason: ErrorReason };

type Write = { readonly traceId: string; readonly at: Date };

type Meeting = { readonly id: string; readonly jdArea: string; readonly slug: string };

async function existingTranscript(tx: Transaction, input: TranscriptInput) {
  const [row] = await tx
    .select({ id: pages.id })
    .from(pages)
    .where(
      and(
        eq(pages.type, TRANSCRIPT),
        sql`${pages.frontmatter}->>'meeting' = ${input.frontmatter.meeting}`,
        sql`${pages.frontmatter}->>'sourceId' = ${input.frontmatter.sourceId}`,
      ),
    );
  return row === undefined ? null : { ok: true as const, pageId: row.id, created: false };
}

function slugsOf(meeting: Meeting, pageId: string): readonly string[] {
  const cut = (text: string, most: number) => text.slice(0, most).replace(/-+$/, '');
  const base = cut(`transcript-${meeting.slug}`, MOST_SLUG);
  return [base, `${cut(base, MOST_SLUG - 9)}-${pageId.slice(0, 8)}`];
}

async function insertTranscript(
  tx: Transaction,
  actor: Principal,
  page: { readonly input: TranscriptInput; readonly meeting: Meeting; readonly slug: string },
  traceId: string,
): Promise<boolean> {
  const { input, meeting, slug } = page;
  const [row] = await tx
    .insert(pages)
    .values({
      id: input.pageId,
      type: TRANSCRIPT,
      jdArea: meeting.jdArea,
      slug,
      title: input.title,
      parentId: meeting.id,
      frontmatter: input.frontmatter,
      bodyMd: input.bodyMd,
      version: 1,
      status: 'active',
    })
    .onConflictDoNothing()
    .returning();
  if (row === undefined) return false;
  await snapshot(tx, row, actor, { traceId, requestId: null });
  return true;
}

async function writeOnce(
  tx: Transaction,
  actor: Principal,
  page: { readonly input: TranscriptInput; readonly meeting: Meeting },
  traceId: string,
): Promise<TranscriptPage> {
  for (const slug of slugsOf(page.meeting, page.input.pageId)) {
    const found = await existingTranscript(tx, page.input);
    if (found !== null) return found;
    if (await insertTranscript(tx, actor, { ...page, slug }, traceId)) {
      return { ok: true, pageId: page.input.pageId, created: true };
    }
  }
  return (await existingTranscript(tx, page.input)) ?? { ok: false, reason: 'page_exists' };
}

export async function createTranscriptPage(
  db: Database,
  actor: Principal,
  raw: TranscriptPageInput,
  write: Write,
): Promise<TranscriptPage> {
  const parsed = transcriptInputSchema.safeParse(raw);
  if (!parsed.success) return { ok: false, reason: 'invalid_frontmatter' };
  const input = parsed.data;
  if (actor.kind !== 'person') return { ok: false, reason: 'not_permitted' };
  const meeting = await readPage(db, actor, input.frontmatter.meeting, write.at);
  if (meeting?.type !== MEETING) return { ok: false, reason: 'meeting_not_found' };
  if (!can(actor, 'write', { kind: 'area', area: meeting.jdArea }, write.at)) {
    return { ok: false, reason: 'not_permitted' };
  }
  return db.transaction((tx) => writeOnce(tx, actor, { input, meeting }, write.traceId));
}

async function speakersIn(
  tx: Transaction,
  actor: Principal,
  input: z.output<typeof speakersInputSchema>,
  write: Write,
): Promise<PageResult> {
  const stored = await lockedPage(tx, actor, input.pageId, write.at);
  if (stored?.type !== TRANSCRIPT) return { ok: false, reason: 'page_not_found' };
  if (!can(actor, 'write', { kind: 'area', area: stored.jdArea }, write.at)) {
    return { ok: false, reason: 'not_permitted' };
  }
  const frontmatter = transcriptFrontmatterSchema.safeParse({
    ...stored.frontmatter,
    speakers: input.speakers,
  });
  if (!frontmatter.success) return { ok: false, reason: 'invalid_frontmatter' };
  const [row] = await tx
    .update(pages)
    .set({
      frontmatter: frontmatter.data,
      version: sql`${pages.version} + 1`,
      updatedAt: sql`now()`,
    })
    .where(eq(pages.id, stored.id))
    .returning();
  if (row === undefined) return { ok: false, reason: 'page_not_found' };
  await snapshot(tx, row, actor, { traceId: write.traceId, requestId: input.requestId });
  return { ok: true, page: toPage(row) };
}

export async function setTranscriptSpeakers(
  db: Database,
  actor: Principal,
  raw: z.input<typeof speakersInputSchema>,
  write: Write,
): Promise<PageResult> {
  const parsed = speakersInputSchema.safeParse(raw);
  if (!parsed.success) return { ok: false, reason: 'invalid_frontmatter' };
  if (actor.kind !== 'person') return { ok: false, reason: 'not_permitted' };
  const replayed = await replayOf(db, actor, parsed.data.requestId);
  if (replayed !== null) return { ok: true, page: replayed };
  return db.transaction((tx) => speakersIn(tx, actor, parsed.data, write));
}
