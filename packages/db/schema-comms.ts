import { sql } from 'drizzle-orm';
import { bigint, check, index, integer, text, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import {
  channelCheckOutcomes,
  chatCommandWords,
  chatFilingOutcomes,
  chatRefusalReasons,
} from '@uw/contracts';
import { IDENTITY_PATTERN, JD_AREA_PATTERN, matches, oneOf } from './checks.ts';
import { instant } from './columns.ts';
import { declareTable } from './declarations.ts';
import { pages } from './schema-platform.ts';
import { tasks } from './schema-tasks.ts';

const internalNever = { classification: 'internal', offlineEligibility: 'never' } as const;
const internalCache = { classification: 'internal', offlineEligibility: 'cache_readonly' } as const;
const restrictedNever = { classification: 'restricted', offlineEligibility: 'never' } as const;

export const pageTopicLinks = declareTable(
  'page_topic_links',
  {
    pageId: uuid('page_id')
      .primaryKey()
      .references(() => pages.id),
    jdArea: text('jd_area').notNull(),
    channel: text('channel').notNull(),
    topic: text('topic').notNull(),
    linkedBy: text('linked_by').notNull(),
    linkedAt: instant('linked_at').notNull(),
  },
  internalCache,
  (t) => [
    uniqueIndex('page_topic_links_topic').on(sql`lower(${t.channel})`, sql`lower(${t.topic})`),
    check(
      'page_topic_links_topic_given',
      sql`length(${t.topic}) BETWEEN 1 AND 60 AND position('/' in ${t.topic}) = 0 AND btrim(${t.topic}) = ${t.topic}`,
    ),
    check('page_topic_links_channel_given', sql`length(btrim(${t.channel})) BETWEEN 1 AND 60`),
    check('page_topic_links_area_form', matches(t.jdArea, JD_AREA_PATTERN)),
    check('page_topic_links_linked_by_identity', matches(t.linkedBy, IDENTITY_PATTERN)),
  ],
);

export const chatFilings = declareTable(
  'chat_filings',
  {
    zulipMessageId: bigint('zulip_message_id', { mode: 'number' }).primaryKey(),
    channel: text('channel').notNull(),
    topic: text('topic').notNull(),
    senderEmail: text('sender_email').notNull(),
    senderPersonId: uuid('sender_person_id'),
    word: text('word').notNull(),
    outcome: text('outcome').notNull(),
    refusalReason: text('refusal_reason'),
    pageId: uuid('page_id').references(() => pages.id),
    createdTaskId: uuid('created_task_id').references(() => tasks.id),
    createdPageId: uuid('created_page_id').references(() => pages.id),
    reviewSetId: uuid('review_set_id'),
    traceId: text('trace_id').notNull(),
    receivedAt: instant('received_at').notNull(),
  },
  internalNever,
  (t) => [
    check('chat_filings_word_known', oneOf(t.word, chatCommandWords)),
    check('chat_filings_outcome_known', oneOf(t.outcome, chatFilingOutcomes)),
    check(
      'chat_filings_refusal_with_reason',
      sql`(${t.outcome} = 'refused') = (${t.refusalReason} IS NOT NULL)`,
    ),
    check(
      'chat_filings_refusal_reason_known',
      sql`${t.refusalReason} IS NULL OR ${oneOf(t.refusalReason, chatRefusalReasons)}`,
    ),
    index('chat_filings_page').on(t.pageId, t.receivedAt),
  ],
);

export const channelChecks = declareTable(
  'channel_checks',
  {
    id: uuid('id').primaryKey(),
    jdArea: text('jd_area').notNull(),
    channel: text('channel'),
    checkedAt: instant('checked_at').notNull(),
    outcome: text('outcome').notNull(),
    readersMissing: uuid('readers_missing')
      .array()
      .notNull()
      .default(sql`'{}'::uuid[]`),
    membersWithoutRead: text('members_without_read')
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    membersWithoutReadCount: integer('members_without_read_count').notNull().default(0),
  },
  restrictedNever,
  (t) => [
    check('channel_checks_outcome_known', oneOf(t.outcome, channelCheckOutcomes)),
    check('channel_checks_area_form', matches(t.jdArea, JD_AREA_PATTERN)),
    check('channel_checks_count_counted', sql`${t.membersWithoutReadCount} >= 0`),
    index('channel_checks_area').on(t.jdArea, t.checkedAt.desc()),
  ],
);
