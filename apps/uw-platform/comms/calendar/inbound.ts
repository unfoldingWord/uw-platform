import { googleCalendarNotificationSchema } from '@uw/contracts';
import type { Executor } from '@uw/db/client';
import type { IngestHandler } from '../../queue/consumer.ts';
import { markDirty, sourceByChannel } from './events.ts';

export type CalendarIngestDeps = {
  readonly db: Executor;
  readonly now: () => Date;
};

export function calendarIngestHandler(deps: CalendarIngestDeps): IngestHandler {
  return async (envelope, logger) => {
    const parsed = googleCalendarNotificationSchema.safeParse(envelope.payload);
    if (!parsed.success) return 'malformed';
    const push = parsed.data;
    const fields = { delivery_id: envelope.deliveryId, resource_state: push.resourceState };
    const source = await sourceByChannel(deps.db, push.channelId);
    if (source === null || source.watchResourceId !== push.resourceId) {
      logger.info('calendar push for no watched calendar', {
        outcome: 'calendar_source_not_found',
        ...fields,
      });
      return 'handled';
    }
    if (push.resourceState === 'sync') {
      logger.info('calendar watch acknowledged', { outcome: 'watch_synced', ...fields });
      return 'handled';
    }
    await markDirty(deps.db, source.id, deps.now());
    logger.info('calendar marked for sync', {
      outcome: 'calendar_dirty',
      ...fields,
      source_id: source.id,
    });
    return 'handled';
  };
}
