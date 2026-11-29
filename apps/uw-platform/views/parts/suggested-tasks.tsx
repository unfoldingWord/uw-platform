import type { Child } from 'hono/jsx';
import { Section } from '@uw/ui/components/section.tsx';
import type { Executor } from '@uw/db/client';
import type { ScreenKernel } from './frame.tsx';
import { SuggestedButtons } from './task-controls.tsx';
import { readTasks, TaskLines } from './task-lines.tsx';

export async function suggestedTasks(db: Executor, screen: ScreenKernel): Promise<Child> {
  const me = screen.caller.actor.personId;
  if (me === null) return null;
  const read = await readTasks(db, screen, {
    kind: 'group',
    conjunction: 'and',
    children: [
      { kind: 'condition', property: 'assignees', operator: 'contains', value: me },
      { kind: 'condition', property: 'status', operator: 'is', value: 'suggested' },
    ],
  });
  if (read === null || read.rows.length === 0) return null;
  const mayConfirm = read.mayWrite;
  return (
    <Section
      title="Suggested for you"
      sub="From agents and meetings. Confirm the ones you will do."
    >
      <TaskLines
        label="Suggested tasks"
        read={read}
        empty="Nothing suggested."
        trailOf={(row) =>
          mayConfirm(row) ? <SuggestedButtons collection="tasks" rowId={row.id} /> : null
        }
      />
    </Section>
  );
}
