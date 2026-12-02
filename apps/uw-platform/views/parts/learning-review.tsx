import type { Page } from '@uw/contracts';
import { Button } from '@uw/ui/components/button.tsx';
import { Disclosure } from '@uw/ui/components/disclosure.tsx';
import { Note } from '@uw/ui/components/note.tsx';
import { Section } from '@uw/ui/components/section.tsx';
import { reasonText } from '@uw/ui/components/text.ts';
import { reviewDateOf, staleLearning } from '../../pages/learning-review.ts';
import { pageLearningPath } from './paths.ts';

export type LearningReviewShown = {
  readonly page: Page;
  readonly writes: boolean;
  readonly at: Date;
  readonly refused: string | null;
};

export function learningReviewable(page: Page, canEdit: boolean, isPerson: boolean): boolean {
  return canEdit && isPerson && page.type === 'learning' && page.status === 'active';
}

function VerdictForm(props: {
  readonly page: Page;
  readonly verdict: 'holds' | 'retire';
  readonly label: string;
  readonly human: boolean;
}) {
  return (
    <form method="post" action={pageLearningPath(props.page.id)} class="m-0">
      <input type="hidden" name="requestId" value={crypto.randomUUID()} />
      <input type="hidden" name="expectedVersion" value={String(props.page.version)} />
      <input type="hidden" name="verdict" value={props.verdict} />
      <Button type="submit" variant={props.human ? 'human' : 'secondary'}>
        {props.label}
      </Button>
    </form>
  );
}

function Refused(props: { readonly refused: string | null }) {
  return props.refused === null ? null : <Note>{`Not saved: ${reasonText(props.refused)}.`}</Note>;
}

function Stale(props: { readonly page: Page; readonly refused: string | null }) {
  const due = reviewDateOf(props.page.frontmatter) ?? '';
  return (
    <Section
      title="Review this learning"
      sub={`Its review date, ${due}, has passed. Say whether it still holds, or retire it.`}
      attrs={{ 'data-learning-review': '' }}
    >
      <Refused refused={props.refused} />
      <p class="m-0 text-sm text-text-3">
        Still holds marks it confirmed as of today, to be reviewed again in 90 days. Retire takes it
        out of what agents read.
      </p>
      <div class="flex flex-wrap gap-2">
        <VerdictForm page={props.page} verdict="holds" label="Still holds" human />
        <VerdictForm page={props.page} verdict="retire" label="Retire" human={false} />
      </div>
    </Section>
  );
}

export function LearningReview(props: { readonly shown: LearningReviewShown | null }) {
  const { shown } = props;
  if (shown === null || !shown.writes) return null;
  if (staleLearning(shown.page, shown.at)) {
    return <Stale page={shown.page} refused={shown.refused} />;
  }
  return (
    <div data-learning-review="">
      <Refused refused={shown.refused} />
      <Disclosure open={false} summary="Retire this learning">
        <p class="m-0 text-sm text-text-3">
          A retired learning is hidden from lists and search, and agents no longer read it.
        </p>
        <VerdictForm page={shown.page} verdict="retire" label="Retire" human={false} />
      </Disclosure>
    </div>
  );
}
