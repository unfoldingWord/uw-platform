import { randomUUID } from 'node:crypto';
import type { Principal } from '@uw/contracts';
import type { Database } from '@uw/db/client';
import { projectSeededPersona, seedHarness, seedPage } from '@uw/db/test-seed';
import {
  correlatorPersona,
  personaPageDraft,
  type ModelEngine,
  type TurnRequest,
} from '@uw/harness';
import { seedCalendarEvent, seedMeetingRow } from '../comms/assist/testing/seed.ts';
import { AREA, idOf, seedSource } from './meetings-rig.ts';

const TRANSCRIPT_BODY = [
  '**Ana Lima** [00:00:05] Welcome to the Ruth translation review.',
  '**Ben Okafor** [00:01:10] I will send the Ruth budget by Friday.',
  '**Ana Lima** [00:02:00] The Ruth translation checks look good.',
].join('\n');

export type SeededMeeting = { readonly meetingPageId: string; readonly transcriptPageId: string };

async function seedEvent(
  db: Database,
  organizer: Principal,
  attendees: readonly Principal[],
): Promise<string> {
  const sourceId = await seedSource(db, { watcher: organizer, calendarId: `${randomUUID()}@cal` });
  const people = attendees.map((person) => ({ email: person.email ?? '', personId: idOf(person) }));
  return seedCalendarEvent(db, sourceId, people);
}

export async function seedMeeting(
  db: Database,
  organizer: Principal,
  attendees: readonly Principal[] = [],
): Promise<SeededMeeting> {
  const title = 'Ruth translation sync';
  const calendarEventRowId = await seedEvent(db, organizer, attendees);
  const meetingPageId = randomUUID();
  const transcriptPageId = randomUUID();
  await seedPage(db, {
    id: meetingPageId,
    type: 'meeting',
    status: 'active',
    jdArea: AREA,
    slug: `meeting-${meetingPageId.slice(0, 8)}`,
    title,
    bodyMd: 'Agenda',
    frontmatter: { timeZone: null },
  });
  await seedMeetingRow(db, {
    pageId: meetingPageId,
    jdArea: AREA,
    organizerPersonId: idOf(organizer),
    createdBy: organizer.identity,
    calendarEventRowId,
  });
  await seedPage(db, {
    id: transcriptPageId,
    type: 'transcript',
    status: 'active',
    jdArea: AREA,
    parentId: meetingPageId,
    slug: `transcript-${transcriptPageId.slice(0, 8)}`,
    title: `Transcript of ${title}`,
    bodyMd: TRANSCRIPT_BODY,
    frontmatter: {
      meeting: meetingPageId,
      source: 'zoom',
      sourceId: transcriptPageId,
      recordedAt: '2026-11-20T15:00:00.000Z',
      durationSeconds: 3600,
      language: null,
      speakers: [],
    },
  });
  return { meetingPageId, transcriptPageId };
}

export async function seedCorrelator(db: Database, owner: Principal): Promise<void> {
  const harnessId = randomUUID();
  await seedHarness(db, { id: harnessId, key: `assist-${harnessId.slice(0, 8)}`, jdArea: AREA });
  const draft = personaPageDraft(
    correlatorPersona,
    { id: harnessId, jdArea: AREA },
    owner.identity,
  );
  const pageId = randomUUID();
  await seedPage(db, {
    id: pageId,
    type: 'persona',
    status: 'active',
    jdArea: AREA,
    slug: draft.slug,
    title: draft.title,
    bodyMd: draft.bodyMd,
    frontmatter: { ...draft.frontmatter, status: 'active' },
  });
  await projectSeededPersona(db, pageId);
}

export type ScriptedEngine = ModelEngine & { readonly asked: TurnRequest[] };

export function scriptedEngine(replies: readonly (string | null)[]): ScriptedEngine {
  const asked: TurnRequest[] = [];
  return {
    asked,
    turn: async (request) => {
      const text = replies.at(asked.length) ?? null;
      asked.push(request);
      const usage = {
        inputTokens: 1,
        outputTokens: 1,
        costMicros: null,
        costBasis: 'metered' as const,
      };
      return {
        toolCalls: [],
        text,
        stopReason: 'end_turn',
        usage,
        resolvedProvider: null,
        resolvedModel: request.model,
      };
    },
    spend: async (since) => ({ spentMinor: 0, currency: 'USD', since, asOf: since }),
  };
}

export function assistDeps(db: Database, engine: ModelEngine) {
  return {
    db,
    engine,
    announce: null,
    now: () => new Date(),
    newId: () => randomUUID(),
    traceId: randomUUID(),
  };
}

export function recordingStep(names: string[]) {
  return async <T>(name: string, work: () => Promise<T>): Promise<T> => {
    names.push(name);
    const value: unknown = JSON.parse(JSON.stringify(await work()));
    return value as T;
  };
}
