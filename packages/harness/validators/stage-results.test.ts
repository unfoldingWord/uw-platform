import { newEventSchema, type HarnessEvent, type PageStatus, type PageType } from '@uw/contracts';
import { describe, expect, it } from 'vitest';
import { replay } from '../items/fold.ts';
import type { PageFacts } from '../ports.ts';
import type { ValidationContext } from './context.ts';
import { runValidators } from './registry.ts';

const harnessId = '00000000-0000-4000-8000-0000000002a1';
const itemId = '00000000-0000-4000-8000-0000000002b1';
const planId = '00000000-0000-4000-8000-0000000002c1';
const runId = '00000000-0000-4000-8000-0000000002d1';

function event(n: number, name: string, evidence: Record<string, unknown>): HarnessEvent {
  return {
    ...newEventSchema.parse({
      eventId: `00000000-0000-4000-8000-${(0x2e00 + n).toString(16).padStart(12, '0')}`,
      harnessId,
      itemId,
      name,
      at: new Date(Date.parse('2026-12-03T09:00:00.000Z') + n * 1000).toISOString(),
      actor: 'agent:builder',
      evidence,
      traceId: '00000000-0000-4000-8000-0000000002e1',
      requestId: null,
    }),
    position: n,
  };
}

function createdAt(stage: string): HarnessEvent {
  return event(1, 'item_created', { stage, title: 'Item', pageId: null, priority: 0, due: null });
}

function verified(n: number): HarnessEvent {
  return event(n, 'premise_verified', { runId, reason: 'the sync still drops jobs' });
}

function contextOf(
  events: readonly HarnessEvent[],
  pages: readonly PageFacts[] = [],
): ValidationContext {
  const item = replay(events);
  if (item === null) throw new Error('no item');
  return { item, events, pages: new Map(pages.map((p) => [p.id, p])), attaching: [] };
}

function page(type: PageType, status: PageStatus): PageFacts {
  return {
    id: planId,
    type,
    status,
    jdArea: '80-89',
    title: 'Plan',
    bodyMd: '',
    frontmatter: {},
    version: 1,
  };
}

const noVerdict = ['premise_holds: no holds verdict since the item entered the stage'];

describe('premise_holds', () => {
  it('passes once a holds verdict is recorded at the stage', () => {
    expect(runValidators(['premise_holds'], contextOf([createdAt('scope'), verified(2)]))).toEqual(
      [],
    );
  });

  it('fails when no verdict was recorded', () => {
    expect(runValidators(['premise_holds'], contextOf([createdAt('scope')]))).toEqual(noVerdict);
  });

  it("counts a person's submit as their judgement", () => {
    const context = { ...contextOf([createdAt('scope')]), byPerson: true };
    expect(runValidators(['premise_holds'], context)).toEqual([]);
  });

  it('does not count a verdict recorded before the item came back into the stage', () => {
    const events = [
      createdAt('scope'),
      verified(2),
      event(3, 'stage_advanced', { from: 'scope', to: 'plan' }),
      event(4, 'loop_edge_taken', { from: 'plan', to: 'scope' }),
    ];
    expect(runValidators(['premise_holds'], contextOf(events))).toEqual(noVerdict);
    expect(runValidators(['premise_holds'], contextOf([...events, verified(5)]))).toEqual([]);
  });
});

describe('plan_attached', () => {
  const attached = event(2, 'plan_attached', { pageId: planId, runId });

  it('passes when an active plan page is attached', () => {
    const context = contextOf([createdAt('plan'), attached], [page('plan', 'active')]);
    expect(runValidators(['plan_attached'], context)).toEqual([]);
  });

  it("counts a person's submit as their judgement", () => {
    const context = { ...contextOf([createdAt('plan')]), byPerson: true };
    expect(runValidators(['plan_attached'], context)).toEqual([]);
  });

  it('fails with no plan attached', () => {
    expect(runValidators(['plan_attached'], contextOf([createdAt('plan')]))).toEqual([
      'plan_attached: no plan page',
    ]);
  });

  it('fails when the attached page is missing or is not an active plan', () => {
    expect(runValidators(['plan_attached'], contextOf([createdAt('plan'), attached]))).toEqual([
      `plan_attached: page ${planId} does not exist`,
    ]);
    const retired = contextOf([createdAt('plan'), attached], [page('plan', 'retired')]);
    expect(runValidators(['plan_attached'], retired)).toEqual([
      `plan_attached: page ${planId} is not an active plan`,
    ]);
    const learning = contextOf([createdAt('plan'), attached], [page('learning', 'active')]);
    expect(runValidators(['plan_attached'], learning)).toEqual([
      `plan_attached: page ${planId} is not an active plan`,
    ]);
  });
});
