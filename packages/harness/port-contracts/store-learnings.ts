import { expect, it } from 'vitest';
import type { SeededPage } from './store-gateways.ts';
import { uid } from './store-gateway-fixtures.ts';
import type { Store } from '../ports.ts';

export type ViewsSubject = () => {
  readonly store: Store;
  seedPage(page: SeededPage): Promise<void>;
};

function learningOf(n: number, status: SeededPage['status'], frontmatter: object): SeededPage {
  return {
    id: uid(0x4800 + n),
    type: 'learning',
    status,
    jdArea: '80-89',
    title: `Learning ${n}`,
    bodyMd: 'what we learned',
    frontmatter: { supersedes: [], review_by: null, ...frontmatter },
    slug: `gateway-views-learning-${n}`,
  };
}

const reviewed = { as_of: '2026-01-01', review_by: '2026-09-01' };

const learnings: readonly SeededPage[] = [
  learningOf(1, 'active', { confidence: 'assumed', ...reviewed }),
  learningOf(2, 'draft', { confidence: 'inferred', as_of: '2026-06-01' }),
  learningOf(3, 'active', { confidence: 'observed', ...reviewed }),
  learningOf(4, 'retired', { confidence: 'assumed', ...reviewed }),
  learningOf(5, 'active', { confidence: 'inferred', ...reviewed, review_by: '2026-12-01' }),
  learningOf(6, 'active', { confidence: 'assumed', as_of: '2026-07-10' }),
  learningOf(7, 'active', { confidence: 'assumed', as_of: 'last spring', review_by: 'soon' }),
  learningOf(8, 'active', { confidence: 'inferred', as_of: '2026-02-31' }),
  learningOf(9, 'active', { confidence: 'confirmed', as_of: '2026-01-01' }),
  learningOf(10, 'active', { confidence: 'confirmed', ...reviewed, review_by: '2026-10-03' }),
];

function describeStaleLearnings(subject: ViewsSubject): void {
  it('staleLearnings answers learnings past the review date they name, assumed and inferred ones past 90 days without one, and never a retired one', async () => {
    for (const page of learnings) await subject().seedPage(page);
    const mine = new Set(learnings.map((page) => page.id));
    const stale = await subject().store.transaction((tx) =>
      tx.pages.read.staleLearnings('2026-10-03', 5000),
    );
    expect(stale.map((page) => page.id).filter((id) => mine.has(id))).toEqual([
      uid(0x4801),
      uid(0x4802),
      uid(0x4803),
    ]);
    await expect(
      subject().store.transaction((tx) => tx.pages.read.staleLearnings('October 3', 10)),
    ).rejects.toBeInstanceOf(RangeError);
  });
}

const older = uid(0x4800 + 11);
const contradictions: readonly SeededPage[] = [
  learningOf(11, 'active', { confidence: 'observed', as_of: '2026-05-01' }),
  learningOf(12, 'active', {
    confidence: 'observed',
    as_of: '2026-06-01',
    supersedes: [older],
    contradicts: true,
  }),
  learningOf(13, 'retired', {
    confidence: 'observed',
    as_of: '2026-06-02',
    supersedes: [older],
    contradicts: true,
  }),
  learningOf(14, 'retired', { confidence: 'observed', as_of: '2026-04-01' }),
  learningOf(15, 'suggested', {
    confidence: 'assumed',
    as_of: '2026-06-03',
    supersedes: [uid(0x4800 + 14)],
    contradicts: true,
  }),
  learningOf(16, 'active', {
    confidence: 'observed',
    as_of: '2026-06-04',
    supersedes: [older],
    contradicts: false,
  }),
  learningOf(17, 'draft', {
    confidence: 'observed',
    as_of: '2026-06-05',
    supersedes: 'not a list',
    contradicts: true,
  }),
];

function describeContradictions(subject: ViewsSubject): void {
  it('contradictions answers live learnings flagged contradicts whose superseded learning is still not retired', async () => {
    for (const page of contradictions) await subject().seedPage(page);
    const mine = new Set(contradictions.map((page) => page.id));
    const found = await subject().store.transaction((tx) => tx.pages.read.contradictions(5000));
    expect(found.map((page) => page.id).filter((id) => mine.has(id))).toEqual([uid(0x4800 + 12)]);
    for (const limit of [0, 5001]) {
      await expect(
        subject().store.transaction((tx) => tx.pages.read.contradictions(limit)),
      ).rejects.toBeInstanceOf(RangeError);
    }
  });
}

export function describeStoreLearnings(subject: ViewsSubject): void {
  describeStaleLearnings(subject);
  describeContradictions(subject);
}
