import { workflowBudgetMinorSchema } from '@uw/contracts';
import type { Caller } from '../caller.ts';
import { draft, recordContext, recordHarnessEvents } from '../items/record.ts';
import { lockKeys } from '../lock-keys.ts';
import { accepted, refused, type KernelOutcome } from '../outcome.ts';
import type { Ports } from '../ports.ts';
import type { HarnessScene } from '../reads/scene.ts';
import { adminRefusal, agentRefusal } from './rules.ts';

type BudgetPorts = Pick<Ports, 'clock' | 'grants' | 'ids' | 'store'>;

export type WorkflowBudgetInput = {
  readonly harnessId: string;
  readonly monthlyMinor: number | null;
};

const budgetSchema = workflowBudgetMinorSchema.nullable();

export async function setWorkflowBudget(
  ports: BudgetPorts,
  caller: Caller,
  input: WorkflowBudgetInput,
): Promise<KernelOutcome<HarnessScene>> {
  const agent = agentRefusal(caller);
  if (agent !== null) return agent;
  if (!budgetSchema.safeParse(input.monthlyMinor).success) {
    return refused('malformed_command', { why: 'monthlyMinor' });
  }
  const at = ports.clock.now();
  return ports.store.transaction(async (tx) => {
    await tx.lock(lockKeys.harnessStages(input.harnessId));
    const harness = await tx.harnesses.read.byId(input.harnessId);
    if (harness === null) return refused('harness_not_found', { harnessId: input.harnessId });
    const denied = await adminRefusal(ports, tx, caller, harness, at);
    if (denied !== null) return denied;
    const stages = await tx.harnessStages.read.forHarness(harness.id);
    const monthlyMinor = input.monthlyMinor;
    if (harness.budgetMonthlyMinor === monthlyMinor) return accepted({ harness, stages });
    if (!(await tx.harnesses.write.setBudget(harness.id, monthlyMinor))) {
      return refused('harness_not_found', { harnessId: harness.id });
    }
    await recordHarnessEvents(tx, recordContext(ports, caller, at), harness.id, [
      draft('workflow_budget_set', { monthlyMinor }),
    ]);
    return accepted({ harness: { ...harness, budgetMonthlyMinor: monthlyMinor }, stages });
  });
}
