import { z } from 'zod';

export const timerEverySchema = z.enum(['day', 'week', 'month']);
export type TimerEvery = z.infer<typeof timerEverySchema>;

export const timerMissSchema = z.enum([
  'late',
  'previous_open',
  'no_live_delegation',
  'not_permitted',
  'stage_not_found',
]);
export type TimerMiss = z.infer<typeof timerMissSchema>;

export const TIMER_TITLE_LIMIT = 200;
export const TIMER_DATE_TOKEN = '{date}';

const clockTime = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'a time of day as HH:MM in UTC');

export const timerCadenceSchema = z.discriminatedUnion('every', [
  z.strictObject({ every: z.literal('day'), at: clockTime }),
  z.strictObject({
    every: z.literal('week'),
    weekday: z.number().int().min(0).max(6),
    at: clockTime,
  }),
  z.strictObject({
    every: z.literal('month'),
    day: z.number().int().min(1).max(28),
    at: clockTime,
  }),
]);
export type TimerCadence = z.infer<typeof timerCadenceSchema>;

export const timerTitleSchema = z
  .string()
  .max(TIMER_TITLE_LIMIT)
  .refine((value) => value.trim().length > 0, 'not blank');
