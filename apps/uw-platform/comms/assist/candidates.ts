import type { PageType, TranscriptLine } from '@uw/contracts';
import type { Principal } from '@uw/core/principal';
import type { Executor } from '@uw/db/client';
import { searchPages } from '../../pages/search.ts';
import { CASCADE_TYPES } from '../meetings/joins.ts';

export type Candidate = {
  readonly pageId: string;
  readonly type: PageType;
  readonly title: string;
};

const MOST_CANDIDATES = 40;
const MOST_TERMS = 12;
const SHORTEST_TERM = 4;
const WORD = /[\p{L}\p{N}]+/gu;
const COMMON = new Set([
  'that',
  'this',
  'with',
  'have',
  'will',
  'from',
  'they',
  'what',
  'there',
  'about',
  'would',
  'could',
  'should',
  'just',
  'like',
  'yeah',
  'okay',
  'think',
  'know',
  'going',
  'really',
  'also',
  'some',
  'were',
  'been',
  'when',
  'then',
  'them',
  'your',
  'here',
]);

function wordsOf(text: string): string[] {
  return (text.toLowerCase().match(WORD) ?? []).filter(
    (word) => word.length >= SHORTEST_TERM && !COMMON.has(word),
  );
}

export function frequentTerms(lines: readonly TranscriptLine[], extra: string | null): string[] {
  const counts = new Map<string, number>();
  const texts = [...lines.map((line) => line.text), extra ?? ''];
  for (const word of texts.flatMap(wordsOf)) counts.set(word, (counts.get(word) ?? 0) + 1);
  return [...counts.entries()]
    .sort((left, right) => right[1] - left[1] || left[0].localeCompare(right[0]))
    .slice(0, MOST_TERMS)
    .map(([word]) => word);
}

function scoreOf(title: string, weights: ReadonlyMap<string, number>): number {
  return [...new Set(wordsOf(title))].reduce((sum, word) => sum + (weights.get(word) ?? 0), 0);
}

function rankCandidates(found: readonly Candidate[], terms: readonly string[]): Candidate[] {
  const weights = new Map(terms.map((term, index) => [term, terms.length - index]));
  const unique = [...new Map(found.map((page) => [page.pageId, page])).values()];
  return unique
    .map((page) => ({ page, score: scoreOf(page.title, weights) }))
    .sort(
      (left, right) => right.score - left.score || left.page.title.localeCompare(right.page.title),
    )
    .slice(0, MOST_CANDIDATES)
    .map((ranked) => ranked.page);
}

export async function assistCandidates(
  db: Executor,
  actor: Principal,
  terms: readonly string[],
  at: Date,
): Promise<Candidate[]> {
  if (terms.length === 0) return [];
  const text = terms.join(' or ');
  const found: Candidate[] = [];
  for (const type of CASCADE_TYPES) {
    const query = { text, type, area: null, titlesOnly: false, liveOnly: true };
    const pages = await searchPages(db, actor, { ...query, limit: MOST_CANDIDATES }, at);
    found.push(...pages.map((page) => ({ pageId: page.id, type: page.type, title: page.title })));
  }
  return rankCandidates(found, terms);
}

export function candidateList(candidates: readonly Candidate[]): string {
  return candidates.map((page) => `${page.pageId} | ${page.type} | ${page.title}`).join('\n');
}
