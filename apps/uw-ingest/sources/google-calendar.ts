import {
  googleCalendarNotificationSchema,
  type GoogleCalendarNotification,
  type IngestRefusal,
} from '@uw/contracts';
import type { VerifiedDelivery, WebhookSource } from '../env.ts';
import { sameSecret } from './signing.ts';

function notificationOf(headers: Headers): GoogleCalendarNotification | null {
  const parsed = googleCalendarNotificationSchema.safeParse({
    channelId: headers.get('x-goog-channel-id'),
    resourceId: headers.get('x-goog-resource-id'),
    resourceState: headers.get('x-goog-resource-state'),
    messageNumber: headers.get('x-goog-message-number'),
  });
  return parsed.success ? parsed.data : null;
}

async function verifyGoogleCalendar(
  headers: Headers,
  _rawBody: string,
  secret: string,
): Promise<VerifiedDelivery | IngestRefusal> {
  const presented = headers.get('x-goog-channel-token');
  if (presented === null) return 'unsigned';
  if (!(await sameSecret(presented, secret))) return 'bad_signature';
  const notification = notificationOf(headers);
  if (notification === null) return 'malformed_delivery';
  return {
    deliveryId: `gcal:${notification.channelId}:${notification.messageNumber}`,
    event: notification.resourceState,
  };
}

export const googleCalendarSource: WebhookSource = {
  secret: (env) => env.GOOGLE_CALENDAR_CHANNEL_TOKEN,
  verify: verifyGoogleCalendar,
  payloadOf: notificationOf,
};
