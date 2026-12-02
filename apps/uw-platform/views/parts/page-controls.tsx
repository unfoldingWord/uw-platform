import type { Page } from '@uw/contracts';
import { ConfirmControl, confirmable } from './confirm-control.tsx';
import { LearningReview, learningReviewable } from './learning-review.tsx';
import { SkillFile } from './skill-file.tsx';

export type PageControlsShown = {
  readonly page: Page;
  readonly canEdit: boolean;
  readonly isPerson: boolean;
  readonly at: Date;
  readonly refused: string | null;
};

export function PageControls(props: { readonly shown: PageControlsShown }) {
  const { page, canEdit, isPerson, at, refused } = props.shown;
  const writes = learningReviewable(page, canEdit, isPerson);
  return (
    <>
      <ConfirmControl page={page} shown={confirmable(page, canEdit, isPerson)} refused={refused} />
      <LearningReview shown={{ page, writes, at, refused }} />
      <SkillFile page={page} />
    </>
  );
}
