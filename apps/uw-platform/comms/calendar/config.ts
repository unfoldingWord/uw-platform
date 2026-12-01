import { z } from 'zod';
import type { Bindings } from '../../env.ts';

export type ServiceAccountKey = {
  readonly clientEmail: string;
  readonly privateKey: string;
};

export type CalendarConfig = {
  readonly serviceAccount: ServiceAccountKey;
  readonly watchToken: string | null;
};

const keySchema = z.object({
  client_email: z.email().max(254),
  private_key: z.string().startsWith('-----BEGIN PRIVATE KEY-----').max(8000),
});
const watchTokenSchema = z.string().min(1).max(256);

function keyOf(text: string | undefined): ServiceAccountKey | null {
  if (text === undefined) return null;
  try {
    const parsed = keySchema.safeParse(JSON.parse(text));
    if (!parsed.success) return null;
    return { clientEmail: parsed.data.client_email, privateKey: parsed.data.private_key };
  } catch {
    return null;
  }
}

export function calendarConfigOf(env: Bindings): CalendarConfig | null {
  const serviceAccount = keyOf(env.GOOGLE_SERVICE_ACCOUNT_KEY);
  if (serviceAccount === null) return null;
  const token = watchTokenSchema.safeParse(env.GOOGLE_CALENDAR_WATCH_TOKEN);
  return { serviceAccount, watchToken: token.success ? token.data : null };
}
