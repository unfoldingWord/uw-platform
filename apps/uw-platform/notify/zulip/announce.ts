import type { Logger } from '@uw/core/log';
import { channelNoticeText, platformPathSchema } from '@uw/contracts';
import type { ChannelNotice, ZulipDecision } from '@uw/harness';
import type { NotifyConfig } from '../config.ts';
import type { ZulipPoster } from './post.ts';

export type ZulipAnnounce = {
  readonly config: NotifyConfig;
  readonly poster: ZulipPoster | null;
  readonly logger: Logger;
};

function fieldsOf(notice: ChannelNotice) {
  return { jd_area: notice.jdArea, sentence: notice.sentence };
}

export async function announceTo(
  deps: ZulipAnnounce,
  notice: ChannelNotice,
): Promise<ZulipDecision> {
  const { zulip, appOrigin } = deps.config;
  if (zulip === null || appOrigin === null || deps.poster === null) {
    deps.logger.info('zulip not configured', {
      outcome: 'zulip_not_configured',
      ...fieldsOf(notice),
    });
    return 'not_configured';
  }
  const channel = zulip.channels.get(notice.jdArea);
  if (channel === undefined || !platformPathSchema.safeParse(notice.path).success) {
    deps.logger.warn('zulip notice not sent', {
      outcome: 'zulip_channel_unmapped',
      ...fieldsOf(notice),
    });
    return 'dropped';
  }
  const content = channelNoticeText(notice.sentence, appOrigin, notice.path);
  const posted = await deps.poster.post(channel, notice.topic, content);
  deps.logger.info('zulip notice', { outcome: `zulip_${posted}`, ...fieldsOf(notice) });
  return posted === 'posted' ? 'posted' : 'dropped';
}
