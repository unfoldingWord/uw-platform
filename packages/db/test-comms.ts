import type { AnyExecutor } from './any-database.ts';
import { calendarSources } from './schema.ts';

export type SeedCalendarSource = {
  readonly id: string;
  readonly googleCalendarId: string;
  readonly jdArea: string;
  readonly entityPageId: string | null;
  readonly watchedBy: string;
  readonly watchChannelId: string | null;
};

export async function seedCalendarSource(db: AnyExecutor, seed: SeedCalendarSource) {
  await db.insert(calendarSources).values({ ...seed, label: 'Team calendar' });
}
