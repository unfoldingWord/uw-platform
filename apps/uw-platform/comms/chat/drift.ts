import { desc, eq } from 'drizzle-orm';
import {
  channelCheckOutcomeSchema,
  commsCommandSchemas,
  type ChannelCheckOutcome,
  type CommsCommandOf,
  type ErrorReason,
  type JdArea,
} from '@uw/contracts';
import { can } from '@uw/core/acl';
import type { Principal } from '@uw/core/principal';
import type { Database, Executor } from '@uw/db/client';
import { channelChecks } from '@uw/db/schema';
import { createDrizzleGrants } from '@uw/db/store';
import type { ZulipConfig } from '../../notify/zulip/config.ts';
import type { ChatDirectory, ChatUser } from './directory.ts';

const SHOWN_CHECKS = 20;

export type DriftDeps = {
  readonly config: ZulipConfig | null;
  readonly directory: ChatDirectory | null;
  readonly newId: () => string;
  readonly at: Date;
};

export type ChannelCheck = {
  readonly jdArea: JdArea;
  readonly channel: string | null;
  readonly outcome: ChannelCheckOutcome;
  readonly readersMissing: readonly string[];
  readonly membersWithoutRead: readonly string[];
};

export type StoredChannelCheck = ChannelCheck & { readonly id: string; readonly checkedAt: Date };

type Checked =
  | { readonly ok: true; readonly check: ChannelCheck }
  | { readonly ok: false; readonly reason: ErrorReason };

function emptyCheck(jdArea: JdArea, channel: string | null, outcome: ChannelCheckOutcome) {
  return { jdArea, channel, outcome, readersMissing: [], membersWithoutRead: [] };
}

function memberEmails(ids: readonly number[], users: readonly ChatUser[]): readonly string[] {
  const wanted = new Set(ids);
  return users
    .filter((user) => wanted.has(user.userId) && user.active && !user.bot)
    .map((user) => user.email.toLowerCase())
    .sort();
}

async function channelMembers(
  directory: ChatDirectory,
  channel: string,
): Promise<{ readonly emails: readonly string[] } | { readonly refused: ChannelCheckOutcome }> {
  const stream = await directory.streamId(channel);
  if (!stream.ok) return { refused: stream.reason };
  const members = await directory.members(stream.value);
  if (!members.ok) return { refused: members.reason };
  const users = await directory.users();
  if (!users.ok) return { refused: users.reason };
  return { emails: memberEmails(members.value, users.value) };
}

async function diffed(db: Database, jdArea: JdArea, channel: string, deps: DriftDeps) {
  const directory = deps.directory;
  if (directory === null) return emptyCheck(jdArea, channel, 'not_wired');
  const members = await channelMembers(directory, channel);
  if ('refused' in members) return emptyCheck(jdArea, channel, members.refused);
  const readers = await createDrizzleGrants(db).holders(jdArea, deps.at);
  const readerEmails = new Set(readers.map((reader) => reader.email.toLowerCase()));
  const memberSet = new Set(members.emails);
  const readersMissing = readers
    .filter((reader) => !memberSet.has(reader.email.toLowerCase()))
    .map((reader) => reader.personId);
  const membersWithoutRead = members.emails.filter((email) => !readerEmails.has(email));
  const drifts = readersMissing.length > 0 || membersWithoutRead.length > 0;
  const outcome: ChannelCheckOutcome = drifts ? 'drift' : 'in_step';
  return { jdArea, channel, outcome, readersMissing, membersWithoutRead };
}

async function checkOf(db: Database, jdArea: JdArea, deps: DriftDeps): Promise<ChannelCheck> {
  if (deps.config === null) return emptyCheck(jdArea, null, 'not_wired');
  const channel = deps.config.channels.get(jdArea);
  if (channel === undefined) return emptyCheck(jdArea, null, 'not_mapped');
  return diffed(db, jdArea, channel, deps);
}

export async function checkChannel(
  db: Database,
  jdArea: JdArea,
  deps: DriftDeps,
): Promise<ChannelCheck> {
  const check = await checkOf(db, jdArea, deps);
  await db.insert(channelChecks).values({
    id: deps.newId(),
    jdArea: check.jdArea,
    channel: check.channel,
    checkedAt: deps.at,
    outcome: check.outcome,
    readersMissing: [...check.readersMissing],
    membersWithoutRead: [...check.membersWithoutRead],
    membersWithoutReadCount: check.membersWithoutRead.length,
  });
  return check;
}

export async function checkMappedChannels(
  db: Database,
  deps: DriftDeps,
): Promise<readonly ChannelCheck[]> {
  const checks: ChannelCheck[] = [];
  for (const area of deps.config?.channels.keys() ?? []) {
    checks.push(await checkChannel(db, area, deps));
  }
  return checks;
}

export async function checkChannelNow(
  db: Database,
  actor: Principal,
  raw: CommsCommandOf<'check_channel_now'>,
  deps: DriftDeps,
): Promise<Checked> {
  const command = commsCommandSchemas.check_channel_now.safeParse(raw);
  if (!command.success) return { ok: false, reason: 'malformed_command' };
  const area = command.data.jdArea;
  const admin = can(actor, 'admin', { kind: 'area', area }, deps.at);
  if (actor.kind !== 'person' || !admin) return { ok: false, reason: 'not_permitted' };
  return { ok: true, check: await checkChannel(db, area, deps) };
}

export async function channelChecksFor(
  db: Executor,
  actor: Principal,
  jdArea: JdArea,
  at: Date,
): Promise<readonly StoredChannelCheck[] | null> {
  const row = { kind: 'row', table: 'channel_checks', area: jdArea, ownerId: null } as const;
  if (!can(actor, 'read', row, at)) return null;
  const rows = await db
    .select()
    .from(channelChecks)
    .where(eq(channelChecks.jdArea, jdArea))
    .orderBy(desc(channelChecks.checkedAt))
    .limit(SHOWN_CHECKS);
  return rows.map((stored) => ({
    id: stored.id,
    jdArea,
    channel: stored.channel,
    checkedAt: stored.checkedAt,
    outcome: channelCheckOutcomeSchema.parse(stored.outcome),
    readersMissing: stored.readersMissing,
    membersWithoutRead: stored.membersWithoutRead,
  }));
}
