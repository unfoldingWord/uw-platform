import type { Database } from '@uw/db/client';
import { relationTargets } from '../pages/collection-pages.ts';
import { MEETING_ENTITY_REL } from '../comms/meetings/joins.ts';

export function relationTargetsOf(db: Database, meetingPageId: string): Promise<string[]> {
  return db.transaction((tx) => relationTargets(tx, meetingPageId, MEETING_ENTITY_REL));
}
