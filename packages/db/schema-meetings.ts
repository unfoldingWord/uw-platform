import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  check,
  date,
  index,
  integer,
  primaryKey,
  text,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import {
  attendeeResponses,
  calendarCreates,
  calendarEventStatuses,
  calendarPausedReasons,
  calendarSyncOutcomes,
  entityJoins,
  LINK_WHY_LIMIT,
  MAX_RECORDING_BYTES,
  meetingLinkStates,
  ORIGIN_EXCERPT_LIMIT,
  recordingFileKinds,
  recordingStates,
  taskOriginKinds,
} from '@uw/contracts';
import {
  HUMAN_IDENTITY_PATTERN,
  IDENTITY_PATTERN,
  JD_AREA_PATTERN,
  matches,
  oneOf,
} from './checks.ts';
import { instant } from './columns.ts';
import { declareTable } from './declarations.ts';
import { pages } from './schema-platform.ts';
import { tasks } from './schema-tasks.ts';

const internalNever = { classification: 'internal', offlineEligibility: 'never' } as const;
const internalCache = { classification: 'internal', offlineEligibility: 'cache_readonly' } as const;
const internalSync = { classification: 'internal', offlineEligibility: 'sync' } as const;

const humanOrNull = (column: Parameters<typeof matches>[0]) =>
  sql`${column} IS NULL OR ${matches(column, HUMAN_IDENTITY_PATTERN)}`;

export const calendarSources = declareTable(
  'calendar_sources',
  {
    id: uuid('id').primaryKey(),
    googleCalendarId: text('google_calendar_id').notNull().unique('calendar_sources_calendar'),
    jdArea: text('jd_area').notNull(),
    entityPageId: uuid('entity_page_id').references(() => pages.id),
    label: text('label').notNull(),
    watchedBy: text('watched_by').notNull(),
    watchChannelId: text('watch_channel_id'),
    watchResourceId: text('watch_resource_id'),
    watchExpiresAt: instant('watch_expires_at'),
    syncToken: text('sync_token'),
    dirtySince: instant('dirty_since'),
    lastSyncedAt: instant('last_synced_at'),
    lastSyncOutcome: text('last_sync_outcome').notNull().default('not_wired'),
    pausedReason: text('paused_reason'),
    pageToken: text('page_token'),
    dirtyGeneration: bigint('dirty_generation', { mode: 'number' }).notNull().default(0),
    walkGeneration: bigint('walk_generation', { mode: 'number' }),
    fullScanStartedAt: instant('full_scan_started_at'),
    walkedAt: instant('walked_at'),
    walkClaim: uuid('walk_claim'),
    walkClaimedUntil: instant('walk_claimed_until'),
    previousWatchChannelId: text('previous_watch_channel_id'),
    previousWatchResourceId: text('previous_watch_resource_id'),
  },
  internalNever,
  (t) => [
    check(
      'calendar_sources_last_sync_outcome_known',
      oneOf(t.lastSyncOutcome, calendarSyncOutcomes),
    ),
    check(
      'calendar_sources_paused_reason_known',
      sql`${t.pausedReason} IS NULL OR ${oneOf(t.pausedReason, calendarPausedReasons)}`,
    ),
    check('calendar_sources_watched_by_human', matches(t.watchedBy, HUMAN_IDENTITY_PATTERN)),
    check('calendar_sources_area_form', matches(t.jdArea, JD_AREA_PATTERN)),
    check('calendar_sources_label_given', sql`length(btrim(${t.label})) BETWEEN 1 AND 200`),
    index('calendar_sources_watch_channel').on(t.watchChannelId),
    check('calendar_sources_dirty_generation_nonnegative', sql`${t.dirtyGeneration} >= 0`),
    check(
      'calendar_sources_walk_cursor_in_walk',
      sql`(${t.pageToken} IS NULL AND ${t.fullScanStartedAt} IS NULL) OR ${t.walkGeneration} IS NOT NULL`,
    ),
    check(
      'calendar_sources_walk_claim_together',
      sql`(${t.walkClaim} IS NULL) = (${t.walkClaimedUntil} IS NULL)`,
    ),
    index('calendar_sources_previous_watch_channel').on(t.previousWatchChannelId),
    check(
      'calendar_sources_previous_watch_paired',
      sql`(${t.previousWatchChannelId} IS NULL) = (${t.previousWatchResourceId} IS NULL)`,
    ),
  ],
);

export const calendarEvents = declareTable(
  'calendar_events',
  {
    id: uuid('id').primaryKey(),
    sourceId: uuid('source_id')
      .notNull()
      .references(() => calendarSources.id),
    eventId: text('event_id').notNull(),
    icalUid: text('ical_uid'),
    recurringEventId: text('recurring_event_id'),
    status: text('status').notNull(),
    summary: text('summary').notNull().default(''),
    startsAt: instant('starts_at').notNull(),
    endsAt: instant('ends_at').notNull(),
    allDay: boolean('all_day').notNull().default(false),
    timeZone: text('time_zone'),
    organizerEmail: text('organizer_email'),
    zoomMeetingId: text('zoom_meeting_id'),
    platformPageIds: uuid('platform_page_ids')
      .array()
      .notNull()
      .default(sql`'{}'::uuid[]`),
    htmlLink: text('html_link'),
    etag: text('etag'),
    sourceUpdatedAt: instant('source_updated_at'),
    syncedAt: instant('synced_at').notNull(),
    withheld: boolean('withheld').notNull().default(false),
  },
  internalCache,
  (t) => [
    uniqueIndex('calendar_events_source_event').on(t.sourceId, t.eventId),
    check('calendar_events_status_known', oneOf(t.status, calendarEventStatuses)),
    check('calendar_events_summary_bounded', sql`length(${t.summary}) <= 500`),
    index('calendar_events_zoom').on(t.zoomMeetingId, t.startsAt),
    index('calendar_events_recurring').on(t.recurringEventId),
    index('calendar_events_source_synced').on(t.sourceId, t.syncedAt),
    check(
      'calendar_events_withheld_blank',
      sql`NOT ${t.withheld} OR (${t.summary} = '' AND ${t.zoomMeetingId} IS NULL AND ${t.htmlLink} IS NULL AND ${t.organizerEmail} IS NULL AND cardinality(${t.platformPageIds}) = 0)`,
    ),
  ],
);

export const calendarEventAttendees = declareTable(
  'calendar_event_attendees',
  {
    eventRowId: uuid('event_row_id')
      .notNull()
      .references(() => calendarEvents.id, { onDelete: 'cascade' }),
    email: text('email').notNull(),
    personId: uuid('person_id'),
    response: text('response').notNull(),
  },
  internalCache,
  (t) => [
    primaryKey({ name: 'calendar_event_attendees_pk', columns: [t.eventRowId, t.email] }),
    uniqueIndex('calendar_event_attendees_email').on(t.eventRowId, sql`lower(${t.email})`),
    check('calendar_event_attendees_response_known', oneOf(t.response, attendeeResponses)),
  ],
);

export const meetingSeries = declareTable(
  'meeting_series',
  {
    id: uuid('id').primaryKey(),
    jdArea: text('jd_area').notNull(),
    sourceId: uuid('source_id').references(() => calendarSources.id),
    recurringEventId: text('recurring_event_id'),
    zoomMeetingId: text('zoom_meeting_id'),
    entityPageId: uuid('entity_page_id').references(() => pages.id),
    setBy: text('set_by').notNull(),
    setAt: instant('set_at').notNull(),
  },
  internalCache,
  (t) => [
    uniqueIndex('meeting_series_recurring').on(t.sourceId, t.recurringEventId),
    check(
      'meeting_series_keyed',
      sql`${t.recurringEventId} IS NOT NULL OR ${t.zoomMeetingId} IS NOT NULL`,
    ),
    check('meeting_series_area_form', matches(t.jdArea, JD_AREA_PATTERN)),
    check('meeting_series_set_by_identity', matches(t.setBy, IDENTITY_PATTERN)),
  ],
);

export const meetings = declareTable(
  'meetings',
  {
    pageId: uuid('page_id')
      .primaryKey()
      .references(() => pages.id),
    jdArea: text('jd_area').notNull(),
    calendarEventRowId: uuid('calendar_event_row_id')
      .unique('meetings_calendar_event')
      .references(() => calendarEvents.id),
    zoomMeetingId: text('zoom_meeting_id'),
    zoomMeetingUuid: text('zoom_meeting_uuid').unique('meetings_zoom_uuid'),
    seriesId: uuid('series_id').references(() => meetingSeries.id),
    organizerPersonId: uuid('organizer_person_id'),
    entityJoin: text('entity_join').notNull().default('none'),
    startsAt: instant('starts_at').notNull(),
    endsAt: instant('ends_at').notNull(),
    timeZone: text('time_zone'),
    calendarCreate: text('calendar_create').notNull().default('not_asked'),
    createdBy: text('created_by').notNull(),
    createdAt: instant('created_at').notNull(),
    entitySuggestionId: uuid('entity_suggestion_id').references(() => meetingLinkSuggestions.id),
  },
  internalSync,
  (t) => [
    check('meetings_entity_join_known', oneOf(t.entityJoin, entityJoins)),
    check('meetings_calendar_create_known', oneOf(t.calendarCreate, calendarCreates)),
    check('meetings_ends_after_starts', sql`${t.endsAt} > ${t.startsAt}`),
    check('meetings_area_form', matches(t.jdArea, JD_AREA_PATTERN)),
    check('meetings_created_by_identity', matches(t.createdBy, IDENTITY_PATTERN)),
    index('meetings_zoom').on(t.zoomMeetingId, t.startsAt),
    index('meetings_area_starts').on(t.jdArea, t.startsAt),
    check(
      'meetings_entity_suggestion_assisted',
      sql`${t.entitySuggestionId} IS NULL OR ${t.entityJoin} = 'assisted'`,
    ),
  ],
);

export const meetingCreates = declareTable(
  'meeting_creates',
  {
    pageId: uuid('page_id')
      .primaryKey()
      .references(() => meetings.pageId),
    requestDigest: text('request_digest').notNull(),
    calendarSourceId: uuid('calendar_source_id').references(() => calendarSources.id),
    attendees: text('attendees')
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
  },
  internalNever,
  (t) => [
    check('meeting_creates_request_digest_form', sql`${t.requestDigest} ~ '^[0-9a-f]{64}$'`),
    check('meeting_creates_attendees_bounded', sql`cardinality(${t.attendees}) <= 200`),
  ],
);

export const meetingRecordings = declareTable(
  'meeting_recordings',
  {
    id: uuid('id').primaryKey(),
    meetingPageId: uuid('meeting_page_id').references(() => pages.id),
    zoomMeetingUuid: text('zoom_meeting_uuid').notNull(),
    zoomFileId: text('zoom_file_id').notNull().unique('meeting_recordings_zoom_file'),
    fileKind: text('file_kind').notNull(),
    contentType: text('content_type').notNull(),
    bytes: bigint('bytes', { mode: 'number' }),
    r2Key: text('r2_key'),
    sha256: text('sha256'),
    state: text('state').notNull(),
    failureReason: text('failure_reason'),
    hostEmail: text('host_email'),
    recordedFrom: instant('recorded_from').notNull(),
    recordedTo: instant('recorded_to').notNull(),
    storedAt: instant('stored_at'),
    attachedBy: text('attached_by'),
    copyAttempt: uuid('copy_attempt'),
    copyLeaseUntil: instant('copy_lease_until'),
  },
  internalNever,
  (t) => [
    check('meeting_recordings_state_known', oneOf(t.state, recordingStates)),
    check('meeting_recordings_file_kind_known', oneOf(t.fileKind, recordingFileKinds)),
    check(
      'meeting_recordings_stored_complete',
      sql`${t.state} <> 'stored' OR (${t.r2Key} IS NOT NULL AND ${t.sha256} IS NOT NULL AND ${t.bytes} IS NOT NULL AND ${t.storedAt} IS NOT NULL)`,
    ),
    check(
      'meeting_recordings_bytes_bounded',
      sql`${t.bytes} IS NULL OR ${t.bytes} BETWEEN 0 AND ${sql.raw(String(MAX_RECORDING_BYTES))}`,
    ),
    check(
      'meeting_recordings_sha256_form',
      sql`${t.sha256} IS NULL OR ${t.sha256} ~ '^[0-9a-f]{64}$'`,
    ),
    check(
      'meeting_recordings_attached_by_human',
      sql`${t.attachedBy} IS NULL OR (${matches(t.attachedBy, HUMAN_IDENTITY_PATTERN)} AND ${t.meetingPageId} IS NOT NULL)`,
    ),
    check(
      'meeting_recordings_lease_paired',
      sql`(${t.copyAttempt} IS NULL) = (${t.copyLeaseUntil} IS NULL)`,
    ),
    check(
      'meeting_recordings_stored_unleased',
      sql`${t.state} <> 'stored' OR ${t.copyAttempt} IS NULL`,
    ),
    index('meeting_recordings_meeting').on(t.meetingPageId),
    index('meeting_recordings_zoom_uuid').on(t.zoomMeetingUuid),
  ],
);

export const meetingLinkSuggestions = declareTable(
  'meeting_link_suggestions',
  {
    id: uuid('id').primaryKey(),
    meetingPageId: uuid('meeting_page_id')
      .notNull()
      .references(() => pages.id),
    entityPageId: uuid('entity_page_id')
      .notNull()
      .references(() => pages.id),
    confidenceBp: integer('confidence_bp').notNull(),
    why: text('why').notNull(),
    proposedBy: text('proposed_by').notNull(),
    engine: text('engine'),
    model: text('model'),
    state: text('state').notNull(),
    decidedBy: text('decided_by'),
    decidedAt: instant('decided_at'),
    requestId: uuid('request_id').notNull(),
    traceId: text('trace_id').notNull(),
  },
  internalNever,
  (t) => [
    check(
      'meeting_link_suggestions_confidence_bp_range',
      sql`${t.confidenceBp} BETWEEN 0 AND 10000`,
    ),
    check(
      'meeting_link_suggestions_why_given',
      sql`length(btrim(${t.why})) BETWEEN 1 AND ${sql.raw(String(LINK_WHY_LIMIT))}`,
    ),
    check('meeting_link_suggestions_state_known', oneOf(t.state, meetingLinkStates)),
    check('meeting_link_suggestions_proposed_by_identity', matches(t.proposedBy, IDENTITY_PATTERN)),
    check('meeting_link_suggestions_decided_by_human', humanOrNull(t.decidedBy)),
    check(
      'meeting_link_suggestions_decided_together',
      sql`(${t.decidedBy} IS NULL) = (${t.decidedAt} IS NULL) AND (${t.decidedBy} IS NULL) = (${t.state} IN ('pending', 'applied'))`,
    ),
    uniqueIndex('meeting_link_suggestions_pending')
      .on(t.meetingPageId, t.entityPageId)
      .where(sql`${t.state} = 'pending'`),
    index('meeting_link_suggestions_meeting').on(t.meetingPageId),
  ],
);

export const taskOrigins = declareTable(
  'task_origins',
  {
    taskId: uuid('task_id')
      .primaryKey()
      .references(() => tasks.id),
    origin: text('origin').notNull(),
    meetingPageId: uuid('meeting_page_id').references(() => pages.id),
    transcriptPageId: uuid('transcript_page_id').references(() => pages.id),
    lineNo: integer('line_no'),
    excerpt: text('excerpt'),
    zulipMessageId: bigint('zulip_message_id', { mode: 'number' }),
    statedDue: date('stated_due', { mode: 'string' }),
    recordedBy: text('recorded_by').notNull(),
    recordedAt: instant('recorded_at').notNull(),
  },
  internalNever,
  (t) => [
    check('task_origins_origin_known', oneOf(t.origin, taskOriginKinds)),
    check(
      'task_origins_line_with_transcript',
      sql`(${t.lineNo} IS NULL) OR (${t.transcriptPageId} IS NOT NULL AND ${t.lineNo} >= 1)`,
    ),
    check(
      'task_origins_excerpt_bounded',
      sql`${t.excerpt} IS NULL OR length(${t.excerpt}) <= ${sql.raw(String(ORIGIN_EXCERPT_LIMIT))}`,
    ),
    check('task_origins_recorded_by_identity', matches(t.recordedBy, IDENTITY_PATTERN)),
    index('task_origins_meeting').on(t.meetingPageId),
  ],
);
