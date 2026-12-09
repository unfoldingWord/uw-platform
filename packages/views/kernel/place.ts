import { z } from 'zod';

const asked = z.string().nullable();

export const placeSchema = z.strictObject({
  cursor: asked,
  month: asked,
  peek: asked,
  back: asked,
  saved: asked,
  refused: asked,
  viewId: asked,
});

export type Place = z.infer<typeof placeSchema>;

const askedNames = ['cursor', 'month', 'peek', 'back', 'saved', 'refused'] as const;

export function placeOf(url: URL, viewId: string | null): Place {
  const values = askedNames.map((name) => [name, url.searchParams.get(name)] as const);
  return placeSchema.parse({ ...Object.fromEntries(values), viewId });
}
