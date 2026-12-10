import { z } from 'zod';

const crumbSchema = z.strictObject({ label: z.string(), href: z.string().optional() });

const tabSchema = z.strictObject({
  label: z.string(),
  href: z.string(),
  current: z.boolean(),
  count: z.number().int().nonnegative().optional(),
});

const branchItemSchema = z.strictObject({
  label: z.string(),
  href: z.string().optional(),
  code: z.string().optional(),
  nested: z.boolean().optional(),
  depth: z.union([z.literal(1), z.literal(2), z.literal(3)]).optional(),
  open: z.boolean().optional(),
});

export const screenSpecDataSchema = z.strictObject({
  title: z.string(),
  current: z.string(),
  code: z.string().optional(),
  crumbs: z.array(crumbSchema).readonly(),
  tabs: z.array(tabSchema).readonly().optional(),
  branch: z
    .strictObject({ under: z.string(), items: z.array(branchItemSchema).readonly() })
    .optional(),
});

export type ScreenSpecData = z.infer<typeof screenSpecDataSchema>;
