import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { raw } from 'hono/html';
import { describe, expect, it } from 'vitest';
import { slotNames, slotSchema, type SlotName } from './slot.ts';

type WhyNever = 'never' | 'restricted' | 'kernel_output' | 'not_synced';

const serverOnly: Readonly<Record<SlotName, { readonly source: string; readonly why: WhyNever }>> =
  {
    typed: { source: 'apps/uw-platform/views/parts/page-typed.tsx', why: 'not_synced' },
    comms: { source: 'apps/uw-platform/views/parts/page-comms.tsx', why: 'never' },
    policy: { source: 'apps/uw-platform/views/parts/policy-facts.tsx', why: 'not_synced' },
    review_sets: { source: 'apps/uw-platform/pages/review-sets.ts', why: 'not_synced' },
    suggestions: { source: 'apps/uw-platform/pages/suggestions.ts', why: 'not_synced' },
    today_cards: { source: 'apps/uw-platform/views/screens/home.tsx', why: 'kernel_output' },
    panels: { source: 'apps/uw-platform/views/parts/dashboard-panels.tsx', why: 'not_synced' },
    task_origin: { source: 'packages/db/schema-meetings.ts', why: 'never' },
  };

const root = fileURLToPath(new URL('../../../', import.meta.url));

describe('a slot holds server-only markup the copy can never fill', () => {
  it('names a server-only source and a reason for every slot name, and no other', () => {
    expect(Object.keys(serverOnly).sort()).toEqual([...slotNames].sort());
  });

  it.each(Object.entries(serverOnly))('finds the source of %s in the tree', (_name, row) => {
    expect(existsSync(`${root}${row.source}`)).toBe(true);
  });

  it('parses markup built on the Worker', () => {
    const slot = { name: 'comms', kind: 'markup', html: raw('<p>Live</p>') };
    expect(slotSchema.parse(slot)).toEqual(slot);
  });

  it.each([
    { name: 'comms', kind: 'needs_connection' },
    { name: 'typed', kind: 'empty' },
  ])('parses the copy state $kind', (slot) => {
    expect(slotSchema.parse(slot)).toEqual(slot);
  });

  it.each([
    ['plain text as markup', { name: 'comms', kind: 'markup', html: '<p>x</p>' }],
    ['a name outside the closed set', { name: 'charts', kind: 'empty' }],
    ['markup on a copy state', { name: 'comms', kind: 'empty', html: raw('<p>x</p>') }],
    ['an unknown kind', { name: 'comms', kind: 'cached' }],
  ])('refuses %s', (_name, slot) => {
    expect(slotSchema.safeParse(slot).success).toBe(false);
  });
});
