import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closeEmbeddedTemplate } from './embedded.ts';
import { pgConstraint, pgErrorCode } from './errors.ts';
import { databaseTargets, type DatabaseTarget, type OpenedDatabase } from './test-targets.ts';

afterAll(closeEmbeddedTemplate);

type Db = OpenedDatabase['db'];

const meetingPage = '00000000-0000-4000-8000-000000254a01';
const transcriptPage = '00000000-0000-4000-8000-000000254a02';
const programPage = '00000000-0000-4000-8000-000000254a03';
const pending = '00000000-0000-4000-8000-000000254a04';
const applied = '00000000-0000-4000-8000-000000254a05';
const rejected = '00000000-0000-4000-8000-000000254a06';
const task = '00000000-0000-4000-8000-000000254a07';
const check = '00000000-0000-4000-8000-000000254a08';
const stored = '00000000-0000-4000-8000-000000254a09';
const copying = '00000000-0000-4000-8000-000000254a0a';
const loose = '00000000-0000-4000-8000-000000254a0b';
const otherMeeting = '00000000-0000-4000-8000-000000254a0c';
const source = '00000000-0000-4000-8000-000000254a0d';
const event = '00000000-0000-4000-8000-000000254a0e';
const person = 'human:00000000-0000-4000-8000-000000254a0f';

async function refusal(work: PromiseLike<unknown>) {
  try {
    await work;
  } catch (error) {
    return { code: pgErrorCode(error), constraint: pgConstraint(error) };
  }
  throw new Error('expected the database to refuse');
}

function insertPage(db: Db, id: string, type: string, slug: string, body: string) {
  return db.execute(sql`INSERT INTO pages (id, type, jd_area, slug, title, frontmatter,
      body_md, version, status)
    VALUES (${id}, ${type}, '30-39', ${slug}, ${slug}, '{}'::jsonb, ${body}, 1, 'active')`);
}

function insertSuggestion(db: Db, id: string, state: string) {
  const decided = state === 'pending' || state === 'applied' ? null : person;
  return db.execute(sql`INSERT INTO meeting_link_suggestions (id, meeting_page_id,
      entity_page_id, confidence_bp, why, proposed_by, state, decided_by, decided_at,
      request_id, trace_id)
    VALUES (${id}, ${meetingPage}, ${programPage}, 9000, 'Named in the agenda.',
      'agent:correlator', ${state}, ${decided},
      ${decided === null ? null : sql`now()`}, gen_random_uuid(), 'trace')`);
}

function insertRecording(db: Db, id: string, state: string) {
  const done = state === 'stored';
  return db.execute(sql`INSERT INTO meeting_recordings (id, meeting_page_id, zoom_meeting_uuid,
      zoom_file_id, file_kind, content_type, bytes, r2_key, sha256, state, recorded_from,
      recorded_to, stored_at)
    VALUES (${id}, ${meetingPage}, 'uuid-1==', ${id}, 'audio', 'audio/mp4',
      ${done ? 1024 : null}, ${done ? `recordings/${meetingPage}/${id}` : null},
      ${done ? 'ab'.repeat(32) : null}, ${state}, now(), now(), ${done ? sql`now()` : null})`);
}

async function seed(db: Db): Promise<void> {
  await insertPage(db, meetingPage, 'meeting', 'meeting-2026-11-20-sync', 'Agenda');
  await insertPage(db, transcriptPage, 'transcript', 'transcript-sync', '**Ana** [00:00:01] Hi');
  await insertPage(db, programPage, 'program', 'program-a', '');
  await insertSuggestion(db, pending, 'pending');
  await insertSuggestion(db, applied, 'applied');
  await insertSuggestion(db, rejected, 'rejected');
  await db.execute(sql`INSERT INTO tasks (id, jd_area, title, status, created_by, trace_id,
      created_at)
    VALUES (${task}, '30-39', 'Send the report', 'suggested', ${person}, gen_random_uuid(),
      now())`);
  await db.execute(sql`INSERT INTO task_origins (task_id, origin, meeting_page_id,
      transcript_page_id, line_no, excerpt, recorded_by, recorded_at)
    VALUES (${task}, 'meeting', ${meetingPage}, ${transcriptPage}, 1, 'Hi', ${person}, now())`);
  await db.execute(sql`INSERT INTO chat_filings (zulip_message_id, channel, topic, sender_email,
      word, outcome, trace_id, received_at)
    VALUES (1201, '30-39 Comms', 'Annual report', 'ana@example.org', 'help', 'filed',
      'trace', now())`);
  await db.execute(sql`INSERT INTO channel_checks (id, jd_area, channel, checked_at, outcome,
      readers_missing, members_without_read, members_without_read_count)
    VALUES (${check}, '30-39', '30-39 Comms', now(), 'in_step', '{}', '{}', 0)`);
  await insertRecording(db, stored, 'stored');
  await insertRecording(db, copying, 'copying');
  await seedReview(db);
}

async function seedReview(db: Db): Promise<void> {
  await insertPage(db, otherMeeting, 'meeting', 'meeting-2026-11-21-other', 'Agenda');
  await db.execute(sql`INSERT INTO meeting_recordings (id, zoom_meeting_uuid, zoom_file_id,
      file_kind, content_type, state, recorded_from, recorded_to)
    VALUES (${loose}, 'uuid-2==', ${loose}, 'audio', 'audio/mp4', 'pending', now(), now())`);
  await db.execute(sql`INSERT INTO calendar_sources (id, google_calendar_id, jd_area, label,
      watched_by)
    VALUES (${source}, 'team@example.org', '30-39', 'Team', ${person})`);
  await db.execute(sql`INSERT INTO calendar_events (id, source_id, event_id, status, summary,
      starts_at, ends_at, zoom_meeting_id, synced_at)
    VALUES (${event}, ${source}, 'evt-a', 'confirmed', 'Sync', now(),
      now() + interval '1 hour', '123', now())`);
}

function openDatabase(target: DatabaseTarget): () => Db {
  let opened: OpenedDatabase | undefined;
  beforeAll(async () => {
    opened = await target.open();
    await seed(opened.db);
  }, 60_000);
  afterAll(() => opened?.close());
  return () => {
    if (!opened) throw new Error('the database did not open');
    return opened.db;
  };
}

const guard = (constraint: string) => ({ code: '23514', constraint });

function transcriptRules(db: () => Db): void {
  it('CM-10 transcript body and type refuse change (23514, pages_transcript_body_fixed)', async () => {
    const body = sql`UPDATE pages SET body_md = 'rewritten' WHERE id = ${transcriptPage}`;
    expect(await refusal(db().execute(body))).toEqual(guard('pages_transcript_body_fixed'));
    const type = sql`UPDATE pages SET type = 'meeting' WHERE id = ${transcriptPage}`;
    expect(await refusal(db().execute(type))).toEqual(guard('pages_transcript_body_fixed'));
  });

  it('CM-10 lets a transcript change its speaker mapping and status, and other pages their body', async () => {
    await db().execute(sql`UPDATE pages SET frontmatter = '{"speakers":[]}'::jsonb,
      status = 'retired' WHERE id = ${transcriptPage}`);
    await db().execute(sql`UPDATE pages SET body_md = 'New agenda' WHERE id = ${meetingPage}`);
  });
}

function suggestionRules(db: () => Db): void {
  it('CM-15 link suggestion settled states are terminal', async () => {
    const reopen = sql`UPDATE meeting_link_suggestions SET state = 'pending', decided_by = NULL,
      decided_at = NULL WHERE id = ${rejected}`;
    expect(await refusal(db().execute(reopen))).toEqual(guard('meeting_link_suggestions_settled'));
    const accept = sql`UPDATE meeting_link_suggestions SET state = 'accepted',
      decided_by = ${person}, decided_at = now() WHERE id = ${applied}`;
    expect(await refusal(db().execute(accept))).toEqual(guard('meeting_link_suggestions_settled'));
    const drop = sql`DELETE FROM meeting_link_suggestions WHERE id = ${pending}`;
    expect(await refusal(db().execute(drop))).toEqual(guard('meeting_link_suggestions_settled'));
  });

  it('CM-15 lets an applied link be undone by a person and a pending one decided', async () => {
    await db().execute(sql`UPDATE meeting_link_suggestions SET state = 'undone',
      decided_by = ${person}, decided_at = now() WHERE id = ${applied}`);
    await db().execute(sql`UPDATE meeting_link_suggestions SET state = 'accepted',
      decided_by = ${person}, decided_at = now() WHERE id = ${pending}`);
  });

  it('CM-15 refuses a link decided by an agent', async () => {
    const id = crypto.randomUUID();
    await insertSuggestion(db(), id, 'pending');
    const byAgent = sql`UPDATE meeting_link_suggestions SET state = 'accepted',
      decided_by = 'agent:correlator', decided_at = now() WHERE id = ${id}`;
    expect(await refusal(db().execute(byAgent))).toEqual(
      guard('meeting_link_suggestions_decided_by_human'),
    );
  });
}

function appendOnlyRules(db: () => Db): void {
  it('CM-5 chat_filings, channel_checks and task_origins are append-only', async () => {
    const cases = [
      [
        sql`UPDATE chat_filings SET outcome = 'refused' WHERE zulip_message_id = 1201`,
        'chat_filings',
      ],
      [sql`DELETE FROM chat_filings WHERE zulip_message_id = 1201`, 'chat_filings'],
      [sql`UPDATE channel_checks SET outcome = 'drift' WHERE id = ${check}`, 'channel_checks'],
      [sql`DELETE FROM channel_checks WHERE id = ${check}`, 'channel_checks'],
      [sql`UPDATE task_origins SET excerpt = 'x' WHERE task_id = ${task}`, 'task_origins'],
      [sql`DELETE FROM task_origins WHERE task_id = ${task}`, 'task_origins'],
    ] as const;
    for (const [statement, table] of cases) {
      expect(await refusal(db().execute(statement))).toEqual(guard(`${table}_append_only`));
    }
  });

  it('CM-9 a stored recording cannot change state', async () => {
    const restate = sql`UPDATE meeting_recordings SET state = 'failed' WHERE id = ${stored}`;
    expect(await refusal(db().execute(restate))).toEqual(guard('meeting_recordings_stored'));
    const drop = sql`DELETE FROM meeting_recordings WHERE id = ${stored}`;
    expect(await refusal(db().execute(drop))).toEqual(guard('meeting_recordings_stored'));
    await db().execute(sql`UPDATE meeting_recordings SET state = 'failed',
      failure_reason = 'unreachable' WHERE id = ${copying}`);
  });

  it('CM-9 refuses a recording over 4 GiB or stored without its key and digest', async () => {
    const big = sql`UPDATE meeting_recordings SET bytes = 4294967297 WHERE id = ${copying}`;
    expect(await refusal(db().execute(big))).toEqual(guard('meeting_recordings_bytes_bounded'));
    const bare = sql`UPDATE meeting_recordings SET state = 'stored' WHERE id = ${copying}`;
    expect(await refusal(db().execute(bare))).toEqual(guard('meeting_recordings_stored_complete'));
  });
}

function attachRules(db: () => Db): void {
  it('a recording joined to a meeting cannot be moved to another or have its attacher changed', async () => {
    await db().execute(sql`UPDATE meeting_recordings SET meeting_page_id = ${meetingPage},
      attached_by = ${person} WHERE id = ${loose}`);
    const move = sql`UPDATE meeting_recordings SET meeting_page_id = ${otherMeeting}
      WHERE id = ${loose}`;
    expect(await refusal(db().execute(move))).toEqual(guard('meeting_recordings_attached'));
    const reattribute = sql`UPDATE meeting_recordings SET attached_by = NULL WHERE id = ${loose}`;
    expect(await refusal(db().execute(reattribute))).toEqual(guard('meeting_recordings_attached'));
  });

  it('records only a person as attacher, and only on a joined recording', async () => {
    const id = crypto.randomUUID();
    const insert = (meeting: string | null, by: string) =>
      db().execute(sql`INSERT INTO meeting_recordings (id, meeting_page_id, zoom_meeting_uuid,
          zoom_file_id, file_kind, content_type, state, attached_by, recorded_from, recorded_to)
        VALUES (${id}, ${meeting}, 'uuid-3==', ${id}, 'audio', 'audio/mp4', 'pending', ${by},
          now(), now())`);
    expect(await refusal(insert(meetingPage, 'agent:correlator'))).toEqual(
      guard('meeting_recordings_attached_by_human'),
    );
    expect(await refusal(insert(null, person))).toEqual(
      guard('meeting_recordings_attached_by_human'),
    );
  });
}

function leaseRules(db: () => Db): void {
  it('CM-9 a copy lease names its attempt and expiry together, and never outlives the store', async () => {
    const half = sql`UPDATE meeting_recordings SET copy_attempt = gen_random_uuid()
      WHERE id = ${copying}`;
    expect(await refusal(db().execute(half))).toEqual(guard('meeting_recordings_lease_paired'));
    const leased = sql`INSERT INTO meeting_recordings (id, meeting_page_id, zoom_meeting_uuid,
        zoom_file_id, file_kind, content_type, bytes, r2_key, sha256, state, copy_attempt,
        copy_lease_until, recorded_from, recorded_to, stored_at)
      VALUES (gen_random_uuid(), ${meetingPage}, 'uuid-4==', 'file-leased', 'audio',
        'audio/mp4', 1, 'recordings/x', ${'ab'.repeat(32)}, 'stored', gen_random_uuid(), now(),
        now(), now(), now())`;
    expect(await refusal(db().execute(leased))).toEqual(
      guard('meeting_recordings_stored_unleased'),
    );
  });
}

function calendarRules(db: () => Db): void {
  it('a withheld calendar event keeps no details or join keys', async () => {
    const withhold = sql`UPDATE calendar_events SET withheld = true WHERE id = ${event}`;
    expect(await refusal(db().execute(withhold))).toEqual(guard('calendar_events_withheld_blank'));
    await db().execute(sql`UPDATE calendar_events SET withheld = true, summary = '',
      zoom_meeting_id = NULL WHERE id = ${event}`);
  });

  it('a calendar walk keeps its cursor inside a walk and its claim with its lease', async () => {
    const cursor = sql`UPDATE calendar_sources SET page_token = 'page-2' WHERE id = ${source}`;
    expect(await refusal(db().execute(cursor))).toEqual(
      guard('calendar_sources_walk_cursor_in_walk'),
    );
    const claim = sql`UPDATE calendar_sources SET walk_claim = gen_random_uuid()
      WHERE id = ${source}`;
    expect(await refusal(db().execute(claim))).toEqual(
      guard('calendar_sources_walk_claim_together'),
    );
    const negative = sql`UPDATE calendar_sources SET dirty_generation = -1 WHERE id = ${source}`;
    expect(await refusal(db().execute(negative))).toEqual(
      guard('calendar_sources_dirty_generation_nonnegative'),
    );
    await db().execute(sql`UPDATE calendar_sources SET page_token = 'page-2',
      walk_generation = 0, full_scan_started_at = now() WHERE id = ${source}`);
  });
}

function reviewTwoRules(db: () => Db): void {
  it('a meeting create keeps a SHA-256 digest and at most 200 attendees', async () => {
    await db().execute(sql`INSERT INTO meetings (page_id, jd_area, starts_at, ends_at,
        created_by, created_at)
      VALUES (${otherMeeting}, '30-39', now(), now() + interval '1 hour', ${person}, now())`);
    const create = (digest: string, attendees: number) =>
      db().execute(sql`INSERT INTO meeting_creates (page_id, request_digest, calendar_source_id,
          attendees)
        VALUES (${otherMeeting}, ${digest}, ${source},
          array_fill('guest@example.org'::text, ARRAY[${attendees}::int]))`);
    expect(await refusal(create('AB'.repeat(32), 1))).toEqual(
      guard('meeting_creates_request_digest_form'),
    );
    expect(await refusal(create('ab'.repeat(32), 201))).toEqual(
      guard('meeting_creates_attendees_bounded'),
    );
    await create('ab'.repeat(32), 200);
  });

  it('a meeting names the suggestion behind its link only while the link is assisted', async () => {
    const point = sql`UPDATE meetings SET entity_suggestion_id = ${applied}
      WHERE page_id = ${otherMeeting}`;
    expect(await refusal(db().execute(point))).toEqual(
      guard('meetings_entity_suggestion_assisted'),
    );
    await db().execute(sql`UPDATE meetings SET entity_join = 'assisted',
      entity_suggestion_id = ${applied} WHERE page_id = ${otherMeeting}`);
  });

  it('a calendar keeps its previous watch channel and resource together', async () => {
    const half = sql`UPDATE calendar_sources SET previous_watch_channel_id = 'chan-old'
      WHERE id = ${source}`;
    expect(await refusal(db().execute(half))).toEqual(
      guard('calendar_sources_previous_watch_paired'),
    );
    await db().execute(sql`UPDATE calendar_sources SET previous_watch_channel_id = 'chan-old',
      previous_watch_resource_id = 'res-old' WHERE id = ${source}`);
  });

  it('only a dismissed task is marked as a dismissed suggestion', async () => {
    const marked = sql`UPDATE tasks SET suggestion_dismissed = true WHERE id = ${task}`;
    expect(await refusal(db().execute(marked))).toEqual(
      guard('tasks_suggestion_dismissed_only_dismissed'),
    );
    await db().execute(sql`UPDATE tasks SET status = 'dismissed', suggestion_dismissed = true
      WHERE id = ${task}`);
    const reopened = sql`UPDATE tasks SET status = 'open' WHERE id = ${task}`;
    expect(await refusal(db().execute(reopened))).toEqual(
      guard('tasks_suggestion_dismissed_only_dismissed'),
    );
  });
}

function topicRules(db: () => Db): void {
  it('CM-1 a page topic is unique per channel ignoring case, and never holds a slash', async () => {
    const link = (page: string, topic: string) =>
      db().execute(sql`INSERT INTO page_topic_links (page_id, jd_area, channel, topic,
          linked_by, linked_at)
        VALUES (${page}, '30-39', '30-39 Comms', ${topic}, ${person}, now())`);
    await link(meetingPage, 'Annual report');
    expect(await refusal(link(programPage, 'annual REPORT'))).toEqual({
      code: '23505',
      constraint: 'page_topic_links_topic',
    });
    expect(await refusal(link(programPage, 'software/item-1'))).toEqual(
      guard('page_topic_links_topic_given'),
    );
  });
}

describe('#254 the comms tables keep what the database must keep', () => {
  describe.each(databaseTargets.map((target) => [target.name, target] as const))(
    'on the %s database',
    (_name, target) => {
      const db = openDatabase(target);
      transcriptRules(db);
      suggestionRules(db);
      appendOnlyRules(db);
      topicRules(db);
      attachRules(db);
      leaseRules(db);
      calendarRules(db);
      reviewTwoRules(db);
    },
  );
});
