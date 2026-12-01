import type { Child } from 'hono/jsx';
import type { FilterGroup } from '@uw/contracts';
import { Section } from '@uw/ui/components/section.tsx';
import type { Executor } from '@uw/db/client';
import type { ScreenKernel } from './frame.tsx';
import { homePath } from './paths.ts';
import { SuggestedButtons } from './task-controls.tsx';
import { readTasks, shownCount, TaskLines } from './task-lines.tsx';

function suggestedTo(personId: string): FilterGroup {
  return {
    kind: 'group',
    conjunction: 'and',
    children: [
      { kind: 'condition', property: 'assignees', operator: 'contains', value: personId },
      { kind: 'condition', property: 'status', operator: 'is', value: 'suggested' },
    ],
  };
}

function pageHref(cursor: string | null): string {
  return `${homePath()}${cursor === null ? '' : `?suggested_after=${cursor}`}#suggested`;
}

export async function suggestedTasks(
  db: Executor,
  screen: ScreenKernel,
  cursor: string | null,
): Promise<Child> {
  const me = screen.caller.actor.personId;
  if (me === null) return null;
  const read = await readTasks(db, screen, suggestedTo(me), cursor);
  if (read === null || (read.rows.length === 0 && cursor === null)) return null;
  const mayConfirm = read.mayWrite;
  return (
    <Section
      title="Suggested for you"
      headingId="suggested"
      sub={`${shownCount(read, 'waiting')} · From agents and meetings. Confirm the ones you will do.`}
    >
      <TaskLines
        label="Suggested tasks"
        read={read}
        empty="Nothing suggested."
        pageHref={pageHref}
        trailOf={(row) =>
          mayConfirm(row) ? <SuggestedButtons collection="tasks" rowId={row.id} /> : null
        }
      />
    </Section>
  );
}
