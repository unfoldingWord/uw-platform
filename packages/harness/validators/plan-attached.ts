import { eventEvidenceSchemas, type HarnessEvent } from '@uw/contracts';
import type { ValidationContext } from './context.ts';

const key = 'plan_attached';

export function attachedPlanIds(events: readonly HarnessEvent[]): readonly string[] {
  return events
    .filter((event) => event.name === key)
    .map((event) => eventEvidenceSchemas.plan_attached.parse(event.evidence).pageId);
}

export function planAttached(context: ValidationContext): readonly string[] {
  if (context.byPerson === true) return [];
  const pageId = attachedPlanIds(context.events).at(-1);
  if (pageId === undefined) return [`${key}: no plan page`];
  const page = context.pages.get(pageId);
  if (page === undefined) return [`${key}: page ${pageId} does not exist`];
  if (page.type !== 'plan' || page.status !== 'active') {
    return [`${key}: page ${pageId} is not an active plan`];
  }
  return [];
}
