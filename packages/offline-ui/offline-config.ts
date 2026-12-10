import { z } from 'zod';

const offlineConfigSchema = z.strictObject({
  appCssPath: z.string(),
  islandsPath: z.string(),
  wordmarkPath: z.string(),
  markPath: z.string(),
  offline: z.boolean(),
});

export type OfflineConfig = z.infer<typeof offlineConfigSchema>;

const off: OfflineConfig = {
  appCssPath: '',
  islandsPath: '',
  wordmarkPath: '',
  markPath: '',
  offline: false,
};

export function offlineConfigOf(value: unknown): OfflineConfig {
  const parsed = offlineConfigSchema.safeParse(value);
  return parsed.success ? parsed.data : off;
}
