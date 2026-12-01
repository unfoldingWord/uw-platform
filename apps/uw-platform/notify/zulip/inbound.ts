import { zulipMessageSchema } from '@uw/contracts';
import { handleChatMessage, type ChatDeps } from '../../comms/chat/dispatch.ts';
import type { IngestHandler } from '../../queue/consumer.ts';

export function zulipIngestHandler(deps: ChatDeps): IngestHandler {
  return async (envelope, logger) => {
    const delivery = { delivery_id: envelope.deliveryId };
    if (envelope.payloadTruncated || envelope.payload === null) {
      logger.warn('zulip delivery too large to queue', {
        outcome: 'payload_truncated',
        ...delivery,
      });
      return 'handled';
    }
    const parsed = zulipMessageSchema.safeParse(envelope.payload);
    if (!parsed.success) return 'malformed';
    const message = parsed.data.message;
    if (message.type === 'private') {
      logger.info('zulip private message ignored', {
        outcome: 'zulip_private_ignored',
        ...delivery,
      });
      return 'handled';
    }
    await handleChatMessage(deps, envelope, parsed.data, logger);
    return 'handled';
  };
}
