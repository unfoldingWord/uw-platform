import { z } from 'zod';
import type { Bindings } from '../../env.ts';

export type ZoomConfig = {
  readonly accountId: string;
  readonly clientId: string;
  readonly clientSecret: string;
};

const credential = z.string().regex(/^\S+$/, 'no spaces').min(1).max(500);

const zoomEnvSchema = z.object({
  ZOOM_ACCOUNT_ID: credential,
  ZOOM_CLIENT_ID: credential,
  ZOOM_CLIENT_SECRET: credential,
});

export function zoomConfigOf(env: Bindings): ZoomConfig | null {
  const parsed = zoomEnvSchema.safeParse({
    ZOOM_ACCOUNT_ID: env.ZOOM_ACCOUNT_ID,
    ZOOM_CLIENT_ID: env.ZOOM_CLIENT_ID,
    ZOOM_CLIENT_SECRET: env.ZOOM_CLIENT_SECRET,
  });
  if (!parsed.success) return null;
  return {
    accountId: parsed.data.ZOOM_ACCOUNT_ID,
    clientId: parsed.data.ZOOM_CLIENT_ID,
    clientSecret: parsed.data.ZOOM_CLIENT_SECRET,
  };
}
