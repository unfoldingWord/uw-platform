import { randomUUID } from 'node:crypto';
import type { PageType, Principal } from '@uw/contracts';
import type { Database } from '@uw/db/client';
import { seedCalendarSource } from '@uw/db/test-comms';
import { seedPage } from '@uw/db/test-seed';
import { seedDisplayName } from '@uw/db/test-team';
import { personWith } from './collections.ts';
import type { JoinDeps } from '../comms/meetings/event-meetings.ts';

export const AREA = '80-89';
export const ORIGIN = 'https://platform.example.org';
export const NOW = new Date('2026-11-20T12:00:00.000Z');

export type Rig = {
  readonly ana: Principal;
  readonly ben: Principal;
  readonly vic: Principal;
  readonly ada: Principal;
};

export function idOf(actor: Principal): string {
  if (actor.personId === null) throw new Error('a test person has an id');
  return actor.personId;
}

async function named(db: Database, actor: Principal, displayName: string): Promise<void> {
  await seedDisplayName(db, idOf(actor), displayName);
}

export async function rigOf(db: Database): Promise<Rig> {
  const home = { role: 'viewer', area: '00-09' } as const;
  const ana = await personWith(db, 'ana', [{ role: 'editor', area: AREA }, home]);
  const ben = await personWith(db, 'ben', [{ role: 'editor', area: AREA }, home]);
  const vic = await personWith(db, 'vic', [{ role: 'viewer', area: AREA }, home]);
  const ada = await personWith(db, 'ada', [{ role: 'admin', area: AREA }, home]);
  await named(db, ana, 'Ana Lima');
  await named(db, ben, 'Ben Okafor');
  await named(db, vic, 'Vic Mensah');
  await named(db, ada, 'Ada Obi');
  return { ana, ben, vic, ada };
}

export function emailOf(actor: Principal): string {
  if (actor.email === null) throw new Error('a test person has an email');
  return actor.email;
}

export async function seedEntity(db: Database, type: PageType, title: string): Promise<string> {
  const id = randomUUID();
  await seedPage(db, {
    id,
    type,
    status: 'active',
    jdArea: AREA,
    slug: `${type}-${id.slice(0, 8)}`,
    title,
    bodyMd: '',
  });
  return id;
}

export type SourceSeed = {
  readonly watcher: Principal;
  readonly calendarId: string;
  readonly entityPageId?: string | null;
  readonly channelId?: string | null;
};

export async function seedSource(db: Database, seed: SourceSeed): Promise<string> {
  const id = randomUUID();
  await seedCalendarSource(db, {
    id,
    googleCalendarId: seed.calendarId,
    jdArea: AREA,
    entityPageId: seed.entityPageId ?? null,
    watchedBy: seed.watcher.identity,
    watchChannelId: seed.channelId ?? null,
  });
  return id;
}

export function joinDeps(db: Database, now: Date = NOW): JoinDeps {
  return { db, now: () => now, newId: () => randomUUID(), traceId: randomUUID() };
}
