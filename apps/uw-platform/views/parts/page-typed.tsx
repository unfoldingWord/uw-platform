import type { Child } from 'hono/jsx';
import type { Page } from '@uw/contracts';
import type { Executor } from '@uw/db/client';
import type { ScreenKernel } from './frame.tsx';
import { learningParts } from './learning-section.tsx';
import { ledgerParts } from './ledger-section.tsx';
import { measureParts } from './measure-section.tsx';
import { storyParts } from './story-section.tsx';

export async function typedParts(
  db: Executor,
  screen: ScreenKernel,
  page: Page,
  comms: Child,
): Promise<Child> {
  return (
    <>
      {await measureParts(db, screen, page)}
      {await storyParts(db, screen, page)}
      {await learningParts(db, screen, page)}
      {await ledgerParts(db, screen, page)}
      {comms}
    </>
  );
}
