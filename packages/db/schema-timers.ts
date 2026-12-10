import { sql } from 'drizzle-orm';
import { check, index, integer, text, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { timerEverySchema, TIMER_TITLE_LIMIT } from '@uw/contracts';
import { PERSONA_IDENTITY_PATTERN, matches, oneOf } from './checks.ts';
import { instant } from './columns.ts';
import { declareTable } from './declarations.ts';
import { harnesses } from './schema-harnesses.ts';
import { pages, people } from './schema-platform.ts';

const internalNever = { classification: 'internal', offlineEligibility: 'never' } as const;

export const harnessTimers = declareTable(
  'harness_timers',
  {
    id: uuid('id').primaryKey(),
    harnessId: uuid('harness_id')
      .notNull()
      .references(() => harnesses.id),
    persona: text('persona').notNull(),
    every: text('every').notNull(),
    atMinute: integer('at_minute').notNull(),
    weekday: integer('weekday'),
    monthDay: integer('month_day'),
    title: text('title').notNull(),
    inputPageId: uuid('input_page_id').references(() => pages.id),
    nextRunAt: instant('next_run_at').notNull(),
    lastSlot: instant('last_slot'),
    lastItemId: uuid('last_item_id'),
    setBy: uuid('set_by')
      .notNull()
      .references(() => people.id),
    setAt: instant('set_at').notNull(),
    clearedAt: instant('cleared_at'),
  },
  internalNever,
  (t) => [
    check('harness_timers_persona_form', matches(t.persona, PERSONA_IDENTITY_PATTERN)),
    check('harness_timers_every_known', oneOf(t.every, timerEverySchema.options)),
    check('harness_timers_at_minute_in_day', sql`${t.atMinute} BETWEEN 0 AND 1439`),
    check(
      'harness_timers_weekday_for_week',
      sql`(${t.every} = 'week') = (${t.weekday} IS NOT NULL) AND (${t.weekday} IS NULL OR ${t.weekday} BETWEEN 0 AND 6)`,
    ),
    check(
      'harness_timers_month_day_for_month',
      sql`(${t.every} = 'month') = (${t.monthDay} IS NOT NULL) AND (${t.monthDay} IS NULL OR ${t.monthDay} BETWEEN 1 AND 28)`,
    ),
    check(
      'harness_timers_title_length',
      sql`char_length(${t.title}) BETWEEN 1 AND ${sql.raw(String(TIMER_TITLE_LIMIT))}`,
    ),
    uniqueIndex('harness_timers_one_live_per_persona')
      .on(t.harnessId, t.persona)
      .where(sql`${t.clearedAt} IS NULL`),
    index('harness_timers_due')
      .on(t.nextRunAt, t.id)
      .where(sql`${t.clearedAt} IS NULL`),
    index('harness_timers_harness').on(t.harnessId),
  ],
);

export const harnessTimerItems = declareTable(
  'harness_timer_items',
  {
    itemId: uuid('item_id').primaryKey(),
    harnessId: uuid('harness_id')
      .notNull()
      .references(() => harnesses.id),
    timerId: uuid('timer_id')
      .notNull()
      .references(() => harnessTimers.id),
    persona: text('persona').notNull(),
    slot: instant('slot').notNull(),
  },
  internalNever,
  (t) => [
    check('harness_timer_items_persona_form', matches(t.persona, PERSONA_IDENTITY_PATTERN)),
    index('harness_timer_items_persona').on(t.harnessId, t.persona, t.slot),
  ],
);
