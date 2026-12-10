import { z } from 'zod';

export const reaches = ['live', 'queued', 'needs_connection', 'hidden'] as const;

export const reachSchema = z.enum(reaches);

export type Reach = z.infer<typeof reachSchema>;
